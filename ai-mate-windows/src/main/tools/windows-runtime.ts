import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const inlineCommandLimit = 16 * 1024
const commandLimit = 8 * 1024 * 1024
const commandChunkSize = 64 * 1024

export interface WindowsCommandOptions {
  cwd: string
  home: string
  temporary: string
  dependencyRoot: string
  pythonPackages: string
  npmPrefix: string
  roots: string[]
  network: boolean
  signal?: AbortSignal
}

interface SandboxResult {
  ExitCode: number
  Stdout: string
  Stderr: string
  Error: string
}

function resourceRoot(): string {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  return resourcesPath || path.resolve(__dirname, '../../../resources')
}

function bundledResource(...parts: string[]): string {
  return path.join(resourceRoot(), ...parts)
}

function requiredFile(candidate: string, message: string): string {
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) throw new Error(message)
  return candidate
}

function systemRoot(): string {
  return process.env.SystemRoot || 'C:\\Windows'
}

export function powerShellPath(): string {
  return path.join(systemRoot(), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

export function embeddedPythonPath(): string {
  return requiredFile(bundledResource('python', 'python.exe'), '嵌入式 Python 运行时不完整，请重新安装应用')
}

export function embeddedNodePath(): string {
  return requiredFile(bundledResource('node', 'node.exe'), '嵌入式 Node.js 运行时不完整，请重新安装应用')
}

function findOnPath(name: string): string {
  const candidates = (process.env.PATH || '').split(path.delimiter).filter(Boolean).map((directory) => path.join(directory, name))
  if (name.toLowerCase() === 'git.exe') {
    for (const root of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]) {
      if (root) candidates.push(path.join(root, 'Git', 'cmd', name))
    }
  }
  const executable = candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile())
  if (!executable) throw new Error(`未找到 ${name}，请先安装并加入 PATH`)
  return executable
}

function windowsEnvironment(home: string, temporary: string, pythonPackages: string, npmPrefix: string): NodeJS.ProcessEnv {
  const root = systemRoot()
  const system32 = path.join(root, 'System32')
  return {
    SystemRoot: root,
    SystemDrive: process.env.SystemDrive || 'C:',
    PATH: [path.dirname(embeddedNodePath()), path.dirname(embeddedPythonPath()), npmPrefix, process.env.PATH, system32, path.join(system32, 'WindowsPowerShell', 'v1.0')].filter(Boolean).join(';'),
    HOME: home,
    USERPROFILE: home,
    APPDATA: path.join(temporary, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(temporary, 'AppData', 'Local'),
    TEMP: temporary,
    TMP: temporary,
    PYTHONHOME: path.dirname(embeddedPythonPath()),
    PYTHONPATH: pythonPackages,
    PYTHONUTF8: '1',
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONNOUSERSITE: '1',
    PIP_TARGET: pythonPackages,
    PIP_CACHE_DIR: path.join(path.dirname(pythonPackages), 'pip-cache'),
    PIP_DISABLE_PIP_VERSION_CHECK: '1',
    GIT_TERMINAL_PROMPT: '0',
    npm_config_prefix: npmPrefix,
    npm_config_cache: path.join(path.dirname(npmPrefix), 'npm-cache'),
    npm_config_yes: 'false',
  }
}

export async function runWindowsOcr(target: string, pages: number[], signal?: AbortSignal): Promise<string> {
  if (process.platform !== 'win32') throw new Error('系统 OCR 需要在 Windows 10 或更高版本中运行')
  const script = requiredFile(bundledResource('win-ocr.ps1'), 'Windows OCR 组件不完整，请重新安装应用')
  const temporary = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wbmax-ocr-'))
  try {
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-InputPath', target]
    if (pages.length) args.push('-Pages', pages.join(','))
    const result = await execFileAsync(powerShellPath(), args, {
      timeout: 120000,
      maxBuffer: 20 * 1024 * 1024,
      windowsHide: true,
      shell: false,
      signal,
      env: windowsEnvironment(temporary, temporary, '', ''),
    })
    return result.stdout.trim()
  } catch (error) {
    const processError = error as { stderr?: string; message?: string }
    throw new Error(processError.stderr?.trim() || processError.message || 'Windows OCR 执行失败')
  } finally {
    await fs.promises.rm(temporary, { recursive: true, force: true })
  }
}

async function preparePowerShell(args: string[], temporary: string): Promise<{ args: string[]; note: string }> {
  const commandIndex = args.findIndex((argument) => argument.toLowerCase() === '-command')
  const inline = commandIndex >= 0 ? args[commandIndex + 1] : undefined
  if (inline === undefined) return { args, note: '' }
  const bytes = Buffer.byteLength(inline, 'utf8')
  if (bytes > commandLimit) throw new Error('Shell 命令超过 8MB 上限，请改为读取工作区脚本或数据文件')
  if (bytes <= inlineCommandLimit) return { args, note: '' }
  const scriptPath = path.join(temporary, 'command.ps1')
  const content = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(inline, 'utf8')])
  for (let offset = 0; offset < content.length; offset += commandChunkSize) {
    const chunk = content.subarray(offset, Math.min(offset + commandChunkSize, content.length))
    if (offset === 0) await fs.promises.writeFile(scriptPath, chunk)
    else await fs.promises.appendFile(scriptPath, chunk)
  }
  const next = [...args]
  next.splice(commandIndex, 2, '-File', scriptPath)
  const chunks = Math.ceil(content.length / commandChunkSize)
  return { args: next, note: ` <临时脚本>（超长命令已按 64KB 分块拼接，共 ${chunks} 块，${bytes} bytes）` }
}

function resolveCommand(command: string, args: string[]): { executable: string; args: string[]; readRoots: string[] } {
  if (command === 'python3') return { executable: embeddedPythonPath(), args: ['-B', ...args], readRoots: [path.dirname(embeddedPythonPath())] }
  if (command === 'node') return { executable: embeddedNodePath(), args, readRoots: [path.dirname(embeddedNodePath())] }
  if (command === 'npm' || command === 'npx') {
    const script = bundledResource('node', 'node_modules', 'npm', 'bin', command === 'npm' ? 'npm-cli.js' : 'npx-cli.js')
    return { executable: embeddedNodePath(), args: [requiredFile(script, `嵌入式 ${command} 组件不完整`), ...args], readRoots: [path.dirname(embeddedNodePath())] }
  }
  if (command === 'git') {
    const executable = findOnPath('git.exe')
    const parent = path.dirname(executable)
    const installation = ['cmd', 'bin'].includes(path.basename(parent).toLowerCase()) ? path.dirname(parent) : parent
    return { executable, args, readRoots: [installation] }
  }
  if (command === 'powershell') return { executable: requiredFile(powerShellPath(), '当前系统缺少 Windows PowerShell'), args, readRoots: [] }
  throw new Error('命令不在允许列表中')
}

export async function executeWindowsCommand(command: string, argsList: string[], options: WindowsCommandOptions): Promise<{ stdout: string; stderr: string; display: string }> {
  if (process.platform !== 'win32') throw new Error('Windows AppContainer 沙箱需要在 Windows 10 或更高版本中运行')
  const resolved = resolveCommand(command, argsList)
  const prepared = command === 'powershell' ? await preparePowerShell(resolved.args, options.temporary) : { args: resolved.args, note: '' }
  const home = command === 'powershell' ? options.temporary : options.home
  const environment = windowsEnvironment(home, options.temporary, options.pythonPackages, options.npmPrefix)
  const requestPath = path.join(options.temporary, 'sandbox-request.json')
  const request = {
    Executable: resolved.executable,
    Arguments: prepared.args,
    WorkingDirectory: options.cwd,
    EnvironmentVariables: environment,
    ReadRoots: [...new Set([...resolved.readRoots, path.dirname(embeddedPythonPath()), path.dirname(embeddedNodePath())])],
    WriteRoots: [...new Set([...options.roots, options.temporary, options.dependencyRoot])],
    AllowNetwork: options.network,
    TimeoutMs: 120000,
  }
  await fs.promises.writeFile(requestPath, JSON.stringify(request), 'utf8')
  const script = requiredFile(bundledResource('win-sandbox.ps1'), 'Windows AppContainer 沙箱组件不完整，请重新安装应用')
  let raw = ''
  try {
    const result = await execFileAsync(powerShellPath(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-RequestPath', requestPath], {
      cwd: options.cwd,
      timeout: 150000,
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
      shell: false,
      signal: options.signal,
      env: environment,
    })
    raw = result.stdout.trim()
  } catch (error) {
    if (options.signal?.aborted) throw new Error('任务已取消')
    const processError = error as { stdout?: string; stderr?: string; message?: string }
    raw = processError.stdout?.trim() || ''
    if (!raw) throw new Error(processError.stderr?.trim() || processError.message || 'Windows 沙箱启动失败')
  }
  let output: SandboxResult
  try { output = JSON.parse(raw) as SandboxResult } catch { throw new Error(`Windows 沙箱返回了无效结果：${raw.slice(0, 500)}`) }
  if (output.ExitCode === -1) throw new Error(output.Error || 'Windows 沙箱启动失败')
  const timeout = output.ExitCode === 124 ? '命令执行超时\n' : ''
  const exitCode = output.ExitCode !== 0 ? `命令退出码：${output.ExitCode}` : ''
  return {
    stdout: output.Stdout || '',
    stderr: `${output.Stderr || ''}${output.Error ? `${output.Error}\n` : ''}${timeout}${exitCode}`,
    display: `$ ${command} ${argsList.join(' ')}${prepared.note}`,
  }
}
