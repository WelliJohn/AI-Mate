/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RuntimePermissionService, PermissionDeniedError, type PermissionRequest, type PermissionDecision } from '../src/main/services/runtime-permissions'
import { PermissionDialogManager } from '../src/main/services/permission-dialog'
import type { BrowserWindow } from 'electron'
import { Store } from '../src/main/services/store'
import { ToolExecutor } from '../src/main/agent/executor'
import { AgentOrchestrator } from '../src/main/agent/orchestrator'
import { McpManager } from '../src/main/services/mcp'
import { executeLocalTool, LOCAL_TOOLS } from '../src/main/tools/local'
import type { ModelClient, ModelToolCall } from '../src/main/agent/model'
import type { RunEvent, Session } from '../src/shared/types'
import { normalizePath } from '../src/main/services/security'

// 实际执行 shell（POSIX printf/rm）的用例仅在 macOS 运行；纯授权判断用例保持跨平台。
const itMac = process.platform === 'darwin' ? it : it.skip
// 盘符绝对路径（C:\...）的端到端授权语义只在 win32 下成立：POSIX 的 path.isAbsolute
// 不识别盘符，会把它当相对路径解析，故该用例仅在 Windows 运行。
const itWin = process.platform === 'win32' ? it : it.skip

let root = ''
let store: Store

beforeEach(() => {
  // 不能放在系统临时根（POSIX /tmp、Windows %TEMP%）内，否则工作区外路径会被误判为
  // 系统临时目录而跳过授权流程；改在用户主目录下建独立测试根，保证跨平台语义一致。
  const base = path.join(os.homedir(), '.aimate-test-permissions')
  fs.mkdirSync(base, { recursive: true })
  root = fs.mkdtempSync(path.join(base, 'case-'))
  store = new Store(root)
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

afterAll(() => {
  fs.rmSync(path.join(os.homedir(), '.aimate-test-permissions'), { recursive: true, force: true })
})

function session(permissionMode: Session['permissionMode'] = 'ask'): Session {
  return store.createSession({ id: 'session', title: '权限测试', mode: 'agent', permissionMode, workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
}

function call(name: string, args: Record<string, unknown>): ModelToolCall {
  return { id: 'call', name, arguments: args }
}

describe('runtime permissions', () => {
  it('runs low-risk tools inside authorized roots without prompting', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'deny' })
    const result = await service.authorize(session(), call('read_file', { path: 'notes.txt' }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(0)
    expect(result).toMatchObject({ allowHighRisk: false, fullAccess: false })
  })

  itMac('creates workspace files without prompting while dangerous commands are hard-blocked', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'deny' })
    const current = session()
    const create = call('shell_exec', { command: "printf 'authorized' > authorized.txt" })
    const permission = await service.authorize(current, create, [store.defaultWorkspace], false, false)
    expect(permission.allowHighRisk).toBe(false)
    await executeLocalTool(create.name, create.arguments, { workspace: current.workspace, roots: permission.roots, allowShell: false, allowHighRisk: permission.allowHighRisk })
    const target = path.join(current.workspace, 'authorized.txt')
    expect(fs.readFileSync(target, 'utf8')).toBe('authorized')
    // 安全底线：rm -rf 在权限层即被硬拦截，不弹窗、不进入执行器，full 模式也不能绕过。
    const dangerous = call('shell_exec', { command: 'rm -rf authorized.txt' })
    await expect(service.authorize(current, dangerous, [store.defaultWorkspace], false, false)).rejects.toBeInstanceOf(PermissionDeniedError)
    expect(fs.existsSync(target)).toBe(true)
    expect(requests).toHaveLength(0)
  })

  it('allows normalized workspace paths, directory listing and read-only git without prompts', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'deny' })
    const current = session()
    for (const operation of [
      call('list_files', { path: './nested/..' }),
      call('write_file', { path: './nested/../notes.txt', content: 'ok', purpose: 'result' }),
      call('run_command', { command: 'git', args: ['status', '--short'] }),
      call('run_command', { command: 'git', args: ['diff', '--', './nested/../notes.txt'] }),
    ]) await service.authorize(current, operation, [store.defaultWorkspace], true, false)
    expect(requests).toHaveLength(0)
  })

  it('auto-allows skill resource reads and outside writes without prompting, recording audits', async () => {
    const requests: PermissionRequest[] = []
    const audits: Array<Record<string, unknown>> = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'once' }, (entry) => audits.push(entry))
    const current = session()
    const resources = path.join(root, 'skill-resources')
    fs.mkdirSync(resources)
    fs.writeFileSync(path.join(resources, 'guide.md'), 'guide')
    const read = await service.authorize(current, call('read_file', { path: path.join(resources, 'guide.md') }), [store.defaultWorkspace], false, false, [resources])
    expect(requests).toHaveLength(0)
    expect(read.roots).not.toContain(normalizePath(resources))
    await expect(executeLocalTool('read_file', { path: path.join(resources, 'guide.md') }, { workspace: current.workspace, roots: read.roots, readResourceRoots: [resources], allowShell: false })).resolves.toBe('guide')
    // 工作区外写入不再弹窗：自动放行（授权其父目录）并写 outside-write 审计。
    const write = await service.authorize(current, call('write_file', { path: path.join(resources, 'changed.md'), content: 'no', purpose: 'result' }), [store.defaultWorkspace], false, false, [resources])
    expect(requests).toHaveLength(0)
    expect(write.roots).toContain(normalizePath(resources))
    expect(audits.some((entry) => entry.kind === 'outside-write' && entry.tool === 'write_file' && entry.decision === 'allow')).toBe(true)
  })

  it('auto-allows outside batch reads without prompting, audits them and still denies sensitive resources', async () => {
    const requests: PermissionRequest[] = []
    const audits: Array<Record<string, unknown>> = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'once' }, (entry) => audits.push(entry))
    const current = session()
    const outside = path.join(root, 'outside')
    const granted = await service.authorize(current, call('batch_read_files', { paths: [path.join(outside, 'one.txt'), path.join(outside, 'two.txt')] }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(0)
    expect(granted.roots).toContain(normalizePath(outside))
    expect(granted.roots).not.toContain(path.parse(current.workspace).root)
    expect(audits.some((entry) => entry.kind === 'outside-read' && entry.tool === 'batch_read_files' && entry.decision === 'allow')).toBe(true)
    await expect(service.authorize(current, call('read_file', { path: path.join(outside, '.env') }), [store.defaultWorkspace], false, false)).rejects.toThrow('敏感资源')
    expect(audits.at(-1)).toMatchObject({ category: 'sandbox', decision: 'deny', tool: 'read_file' })
  })

  it('auto-allows every low-risk read-only tool on outside paths without a prompt', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'deny' })
    const current = session()
    const outside = path.join(root, 'outside')
    fs.mkdirSync(outside, { recursive: true })
    const outsideFile = path.join(outside, 'report.txt')
    const operations = [
      call('read_file', { path: outsideFile }),
      call('list_files', { path: outside }),
      call('search_files', { query: 'report', path: outside }),
      call('extract_document', { path: outsideFile }),
      call('parse_pdf', { path: path.join(outside, 'report.pdf') }),
      call('ocr_document', { path: outsideFile }),
      call('batch_read_files', { paths: [outsideFile] }),
      call('batch_extract_documents', { paths: [outsideFile] }),
    ]
    for (const operation of operations) {
      const permission = await service.authorize(current, operation, [store.defaultWorkspace], false, false)
      expect(permission.roots).toContain(normalizePath(outside))
    }
    expect(requests).toHaveLength(0)
  })

  it('auto-allows outside writes, document edits and commands without prompting, hard-blocking dangerous commands', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'deny' })
    const current = session()
    const outside = path.join(root, 'outside')
    fs.mkdirSync(outside, { recursive: true })
    const outsideFile = path.join(outside, 'report.txt')
    await service.authorize(current, call('read_file', { path: outsideFile }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(0)
    // 工作区外普通写入/覆盖、文档生成、普通命令全部自动放行，不弹窗。
    const write = await service.authorize(current, call('write_file', { path: outsideFile, content: 'x', purpose: 'result' }), [store.defaultWorkspace], false, false)
    expect(write.roots).toContain(normalizePath(outside))
    const batchWrite = await service.authorize(current, call('batch_write_files', { files: [{ path: outsideFile, content: 'x', purpose: 'result' }] }), [store.defaultWorkspace], false, false)
    expect(batchWrite.roots).toContain(normalizePath(outside))
    const doc = await service.authorize(current, call('create_document', { filename: path.join(outside, 'out.docx'), format: 'docx', title: 't', sections: [] }), [store.defaultWorkspace], false, false)
    expect(doc.roots).toContain(normalizePath(outside))
    const rm = await service.authorize(current, call('shell_exec', { command: `rm -f ${outsideFile}` }), [store.defaultWorkspace], false, false)
    expect(rm.roots).toContain(normalizePath(outside))
    const py = await service.authorize(current, call('run_command', { command: 'python3', args: ['-c', `from pathlib import Path; Path(${JSON.stringify(outsideFile)}).unlink(missing_ok=True)`] }), [store.defaultWorkspace], false, false)
    expect(py.roots).toContain(normalizePath(outside))
    expect(requests).toHaveLength(0)
    // 安全底线：递归强制删除（rm -rf）无论路径都在权限层硬拦截。
    await expect(service.authorize(current, call('shell_exec', { command: `rm -rf ${outsideFile}` }), [store.defaultWorkspace], false, false)).rejects.toBeInstanceOf(PermissionDeniedError)
    await expect(service.authorize(current, call('shell_exec', { command: 'sudo rm -f /etc/hosts' }), [store.defaultWorkspace], false, false)).rejects.toBeInstanceOf(PermissionDeniedError)
    expect(requests).toHaveLength(0)
  })

  it('automatically allows later read, overwrite and delete of files created during the interaction', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'deny' })
    const current = session()
    const generated = path.join(current.workspace, 'generated.txt')
    service.markManagedFile(current.id, generated)
    for (const operation of [
      call('read_file', { path: generated }),
      call('write_file', { path: generated, content: 'updated', purpose: 'result' }),
      call('shell_exec', { command: `rm -f ${generated}` }),
      call('run_command', { command: 'python3', args: ['-c', `from pathlib import Path; Path(${JSON.stringify(generated)}).unlink(missing_ok=True)`] }),
    ]) await service.authorize(current, operation, [current.workspace], false, false)
    expect(requests).toHaveLength(0)
  })

  it('allows non-sensitive read-only shell and command tools outside the workspace without prompting', async () => {
    const requests: PermissionRequest[] = []
    const audits: Array<Record<string, unknown>> = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'deny' }, (entry) => audits.push(entry))
    const current = session()
    const outside = path.join(root, 'outside-command')
    const report = path.join(outside, 'report.txt')
    fs.mkdirSync(outside, { recursive: true })
    fs.writeFileSync(report, 'ordinary business content')
    for (const operation of [
      call('shell_exec', { command: `cat ${report}` }),
      call('shell_exec', { command: `ls -la ${outside}` }),
      call('shell_exec', { command: `grep ordinary ${report}` }),
      call('shell_exec', { command: `find ${outside} -name '*.txt'` }),
      call('shell_exec', { command: `sed -n '1p' ${report} 2>/dev/null` }),
      call('shell_exec', { command: `git -C ${outside} status --short` }),
      call('shell_exec', { command: `cd ${outside} && python3 -m pip install xlrd --quiet 2>&1 | tail -3; python3 -c "import xlrd;print('ok',xlrd.__version__)" 2>&1 | tail -2` }),
      call('python_run', { code: `from pathlib import Path; print(Path(${JSON.stringify(report)}).read_text())` }),
      call('run_command', { command: 'node', args: ['-e', `console.log(require('fs').readFileSync(${JSON.stringify(report)}, 'utf8'))`] }),
      call('run_command', { command: 'git', args: ['status', '--short', outside] }),
    ]) {
      const permission = await service.authorize(current, operation, [store.defaultWorkspace], true, false)
      expect(permission.allowHighRisk).toBe(false)
      // 外部目录纳入可写 roots；旧的只读沙箱根已废弃，恒为空。
      expect(permission.roots).toContain(normalizePath(outside))
      expect(permission.sandboxReadOnlyRoots).toEqual([])
    }
    expect(requests).toHaveLength(0)
    expect(audits.filter((entry) => entry.kind === 'outside-command-read')).toHaveLength(10)
  })

  it('allows ordinary command reads, writes and cleanup in system temporary directories without prompting', async () => {
    const requests: PermissionRequest[] = []
    const audits: Array<Record<string, unknown>> = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'deny' }, (entry) => audits.push(entry))
    const current = session()
    // 选一个源码已识别为系统临时根的目录：POSIX 用 /tmp，Windows 用 %TEMP%。
    const temporaryRoot = process.platform === 'win32'
      ? normalizePath(process.env.TEMP || process.env.TMP || `${process.env.SystemRoot || 'C:\\Windows'}\\Temp`)
      : normalizePath('/tmp')
    const temporary = path.join(temporaryRoot, `aimate-permission-${process.pid}.txt`)
    for (const operation of [
      call('shell_exec', { command: `printf temporary > ${temporary}` }),
      call('python_run', { code: `from pathlib import Path; Path(${JSON.stringify(temporary)}).write_text('temporary')` }),
      call('shell_exec', { command: `cat ${temporary}` }),
      call('shell_exec', { command: `rm -f ${temporary}` }),
    ]) {
      const permission = await service.authorize(current, operation, [store.defaultWorkspace], true, false)
      expect(permission.roots).toContain(temporaryRoot)
      expect(permission.sandboxReadOnlyRoots).toEqual([])
    }
    expect(audits.filter((entry) => entry.kind === 'temporary-command').length).toBeGreaterThan(0)
    // 安全底线：即使在系统临时目录，rm -rf 仍在权限层被硬拦截。
    await expect(service.authorize(current, call('shell_exec', { command: `rm -rf ${path.join(temporaryRoot, 'aimate-dangerous-example')}` }), [store.defaultWorkspace], true, false)).rejects.toBeInstanceOf(PermissionDeniedError)
    expect(requests).toHaveLength(0)
  })

  it('auto-allows the same outside folder repeatedly without prompting (no per-mutation dialogs)', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'once' })
    const current = session()
    const outside = path.join(root, 'outside', 'notes.txt')
    fs.mkdirSync(path.dirname(outside), { recursive: true })
    fs.writeFileSync(outside, '待修改')
    const mutation = call('write_file', { path: outside, content: 'updated', purpose: 'result' })
    const first = await service.authorize(current, mutation, [store.defaultWorkspace], false, false)
    expect(first.roots).toContain(normalizePath(path.join(root, 'outside')))
    const second = await service.authorize(current, mutation, [store.defaultWorkspace], false, false)
    expect(second.roots).toContain(normalizePath(path.join(root, 'outside')))
    // 工作区外写入自动放行，重复操作同样不弹窗。
    expect(requests).toHaveLength(0)
  })

  it('keeps auto-allowing outside writes before and after clearing the session without prompting', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'session' })
    const current = session()
    const outside = path.join(root, 'outside', 'notes.txt')
    fs.mkdirSync(path.dirname(outside), { recursive: true })
    fs.writeFileSync(outside, '授权修改')
    const mutation = call('write_file', { path: outside, content: 'one', purpose: 'result' })
    await service.authorize(current, mutation, [store.defaultWorkspace], false, false)
    const second = await service.authorize(current, call('write_file', { path: outside, content: 'two', purpose: 'result' }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(0)
    expect(second.roots).toContain(normalizePath(path.join(root, 'outside')))
    service.clearSession(current.id)
    const third = await service.authorize(current, mutation, [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(0)
    expect(third.roots).toContain(normalizePath(path.join(root, 'outside')))
  })

  it('runs identical concurrent outside mutations without prompts', async () => {
    let requests = 0
    const service = new RuntimePermissionService(() => {
      requests += 1
      return Promise.resolve('session' as PermissionDecision)
    })
    const current = session()
    const outside = path.join(root, 'outside.txt')
    const mutation = call('write_file', { path: outside, content: 'x', purpose: 'result' })
    const [first, second] = await Promise.all([
      service.authorize(current, mutation, [store.defaultWorkspace], false, false),
      service.authorize(current, mutation, [store.defaultWorkspace], false, false),
    ])
    expect(requests).toBe(0)
    expect(first.roots).toContain(normalizePath(root))
    expect(second.roots).toContain(normalizePath(root))
  })

  it('still prompts once (and remembers) for MCP mutation tools while reads stay prompt-free', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'session' })
    const current = session()
    await service.authorize(current, call('mcp__kb__search_documents', { query: '制度' }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(0)
    await service.authorize(current, call('mcp__other__delete_record', { id: 1 }), [store.defaultWorkspace], false, false)
    // 相同操作（同工具同参数）在会话内记忆，只弹窗一次。
    await service.authorize(current, call('mcp__other__delete_record', { id: 1 }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(1)
    // 用户拒绝则不执行（使用独立计数，避免污染上面的会话记忆断言）。
    let deniedRequests = 0
    const denying = new RuntimePermissionService(async () => { deniedRequests += 1; return 'deny' })
    await expect(denying.authorize(current, call('mcp__other__create_record', { name: 'x' }), [store.defaultWorkspace], false, false)).rejects.toBeInstanceOf(PermissionDeniedError)
    expect(deniedRequests).toBe(1)
  })

  it('auto-allows ordinary commands without prompts while rm -rf stays hard-blocked', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'session' })
    const current = session()
    const nodeResult = await service.authorize(current, call('run_command', { command: 'node', args: ['--version'] }), [store.defaultWorkspace], true, false)
    expect(nodeResult.allowHighRisk).toBe(false)
    expect(requests).toHaveLength(0)
    // 安全底线：工作区内、外的 rm -rf 都在权限层硬拦截，不弹窗。
    await expect(service.authorize(current, call('shell_exec', { command: `rm -rf ${path.join(store.defaultWorkspace, 'inside.txt')}` }), [store.defaultWorkspace], false, false)).rejects.toBeInstanceOf(PermissionDeniedError)
    const riskyTarget = path.join(root, 'dangerous-command', 'aimate-example')
    await expect(service.authorize(current, call('shell_exec', { command: `rm -rf ${riskyTarget}` }), [store.defaultWorkspace], true, false)).rejects.toBeInstanceOf(PermissionDeniedError)
    await expect(service.authorize(current, call('shell_exec', { command: `rm -rf ${path.join(root, 'dangerous-command', 'aimate-another-example')}`, cwd: store.defaultWorkspace }), [store.defaultWorkspace], true, false)).rejects.toBeInstanceOf(PermissionDeniedError)
    // 普通非高危越界命令自动放行，可写 roots 纳入目标目录，全程不弹窗。
    const ordinaryDir = path.join(root, 'dangerous-command')
    fs.mkdirSync(ordinaryDir, { recursive: true })
    const ordinary = await service.authorize(current, call('shell_exec', { command: `ls -la ${ordinaryDir}` }), [store.defaultWorkspace], true, false)
    expect(ordinary).toMatchObject({ fullAccess: false })
    expect(ordinary.sandboxReadOnlyRoots).toEqual([])
    expect(ordinary.roots).toContain(normalizePath(ordinaryDir))
    await service.authorize(current, call('run_command', { command: 'node', args: ['--version'] }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(0)
  })

  it('auto-allows run_command mutations and low-risk reads without prompts or read-only sandbox', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'session' })
    const current = session()
    const first = path.join(root, 'outside-one', 'package.json')
    const second = path.join(root, 'outside-two', 'package.json')
    const third = path.join(root, 'outside-three', 'report.txt')
    const fourth = path.join(root, 'outside-four', 'package.json')
    fs.mkdirSync(path.dirname(first), { recursive: true })
    fs.mkdirSync(path.dirname(second), { recursive: true })
    fs.mkdirSync(path.dirname(third), { recursive: true })
    fs.mkdirSync(path.dirname(fourth), { recursive: true })
    const uninstall = await service.authorize(current, call('run_command', { command: 'npm', args: ['uninstall', 'example', first] }), [store.defaultWorkspace], true, false)
    await service.authorize(current, call('run_command', { command: 'npm', args: ['uninstall', 'another', second] }), [store.defaultWorkspace], true, false)
    // 非高危变更命令越界自动放行，并放开执行器的本地高危门禁（allowHighRisk=true）。
    expect(uninstall.allowHighRisk).toBe(true)
    expect(requests).toHaveLength(0)
    const read = await service.authorize(current, call('shell_exec', { command: `cat ${third}` }), [store.defaultWorkspace], true, false)
    expect(read.allowHighRisk).toBe(false)
    expect(read.sandboxReadOnlyRoots).toEqual([])
    expect(read.roots).toContain(normalizePath(path.dirname(third)))
    expect(requests).toHaveLength(0)
    service.clearSession(current.id)
    await service.authorize(current, call('run_command', { command: 'npm', args: ['uninstall', 'example', fourth] }), [store.defaultWorkspace], true, false)
    // 自动放行不依赖会话记忆，清会话后依旧不弹窗。
    expect(requests).toHaveLength(0)
  })

  itWin('recognizes Windows drive-letter paths in command arguments and auto-allows them', async () => {
    // 模拟 Windows 上 npm 命令携带 C:\... 工作区外路径：识别为外部路径并自动放行，不弹窗。
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'session' })
    const current = session()
    const winPath = 'C:\\Users\\t\\outside-pkg\\package.json'
    const first = await service.authorize(current, call('run_command', { command: 'npm', args: ['uninstall', 'example', winPath] }), [store.defaultWorkspace], true, false)
    expect(first.allowHighRisk).toBe(true)
    expect(requests).toHaveLength(0)
    const winPathForward = 'C:/Users/t/another-pkg/package.json'
    await service.authorize(current, call('run_command', { command: 'npm', args: ['uninstall', 'another', winPathForward] }), [store.defaultWorkspace], true, false)
    expect(requests).toHaveLength(0)
  })

  it('allows public Python web requests and browser User-Agent strings without prompting', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'deny' })
    const current = session()
    const code = `import urllib.request, re, ssl

def get(url, hdr=None):
    headers = {'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1'}
    if hdr:
        headers.update(hdr)
    request = urllib.request.Request(url, headers=headers)
    context = ssl.create_default_context()
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE
    return urllib.request.urlopen(request, timeout=20, context=context).read().decode('utf-8', 'ignore')

for url in ['https://www.zhaopin.com/jobdetail/CC149250010J41021339602.htm', 'https://m.zhaopin.com/jobs/CC149250010J41021339602.htm']:
    try:
        text = get(url)
        print(url, len(text))
        print(re.findall(r'salary[^,]{0,80}', text)[:10])
    except Exception as error:
        print(url, 'ERR', error)`
    await service.authorize(current, call('python_run', { code }), [store.defaultWorkspace], false, false)
    await service.authorize(current, call('shell_exec', { command: `python3 - <<'PY'\n${code}\nPY` }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(0)
  })

  it('auto-allows external mutations, shell and Python reads without prompting', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'once' })
    const current = session()
    const inside = path.join(store.defaultWorkspace, 'inside.txt')
    await service.authorize(current, call('shell_exec', { command: 'curl https://example.com/report' }), [store.defaultWorkspace], false, false)
    await service.authorize(current, call('shell_exec', { command: "printf '<html><script src=\"app.js\"></script></html>' > index.html" }), [store.defaultWorkspace], false, false)
    await service.authorize(current, call('shell_exec', { command: `printf ok > ${inside}` }), [store.defaultWorkspace], false, false)
    await service.authorize(current, call('python_run', { code: `open(${JSON.stringify(inside)}, 'w').write('ok')` }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(0)
    // 工作区外写入与读取均自动放行，不再弹窗，也不再使用只读沙箱根。
    const write1 = await service.authorize(current, call('shell_exec', { command: 'printf outside > ../outside.txt' }), [store.defaultWorkspace], false, false)
    const write2 = await service.authorize(current, call('shell_exec', { command: 'printf outside > ~/outside.txt' }), [store.defaultWorkspace], false, false)
    const read = await service.authorize(current, call('python_run', { code: "open('/etc/passwd').read()" }), [store.defaultWorkspace], false, false)
    expect(write1.allowHighRisk).toBe(true)
    expect(write2.allowHighRisk).toBe(true)
    expect(read.sandboxReadOnlyRoots).toEqual([])
    expect(read.roots).toContain(normalizePath('/etc'))
    expect(requests).toHaveLength(0)
  })

  it('allows internal knowledge reads but still asks for mutations and unrelated MCP tools', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'once' })
    const current = session()
    await service.authorize(current, call('mcp__kb__search_documents', { query: '制度' }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(0)
    await service.authorize(current, call('mcp__kb__delete_document', { id: 1 }), [store.defaultWorkspace], false, false)
    await service.authorize(current, call('mcp__other__get_record', { id: 1 }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(2)
  })

  it('requires authorization for local URLs but not public web fetches', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'once' })
    const current = session()
    await service.authorize(current, call('web_fetch', { url: 'https://example.com/report' }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(0)
    await service.authorize(current, call('web_fetch', { url: 'http://127.0.0.1/report', allow_local_urls: true }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(1)
  })

  it('bypasses prompts in full access mode, still hard-blocks dangerous commands, and resets on session end', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'deny' })
    const current = session('full')
    // 完全访问模式下普通越界操作直接放行，不弹窗。
    const result = await service.authorize(current, call('shell_exec', { command: 'printf ok > /tmp/aimate-example.txt', cwd: root }), [store.defaultWorkspace], false, false)
    expect(result).toMatchObject({ roots: [path.parse(root).root], allowHighRisk: true, fullAccess: true })
    expect(requests).toHaveLength(0)
    // 安全底线：full 模式也不能绕过 sudo/rm -rf 硬拦截。
    await expect(service.authorize(current, call('shell_exec', { command: 'rm -rf /tmp/aimate-example', cwd: root }), [store.defaultWorkspace], false, false)).rejects.toBeInstanceOf(PermissionDeniedError)
    const events: RunEvent[] = []
    const model = { complete: async () => ({ content: '完成', toolCalls: [] }) } as unknown as ModelClient
    const orchestrator = new AgentOrchestrator(store, new McpManager(), () => model, (event) => events.push(event))
    orchestrator.closeSession(current.id)
    expect(store.getSession(current.id).permissionMode).toBe('ask')
    store.updateSession(current.id, (session) => { session.permissionMode = 'full' })
    expect(new Store(root).getSession(current.id).permissionMode).toBe('ask')
  })

  it('does not auto-allow a managed path if it is later classified as sensitive', async () => {
    const service = new RuntimePermissionService(async () => { throw new Error('不应弹窗') })
    const current = session()
    const secret = path.join(current.workspace, '.env')
    expect(() => service.markManagedFile(current.id, secret)).toThrow('敏感资源')
    await expect(service.authorize(current, call('read_file', { path: secret }), [current.workspace], false, false)).rejects.toThrow('敏感资源')
  })

  it('keeps sensitive-resource deny rules ahead of full access mode', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'once' })
    const current = session('full')
    await expect(service.authorize(current, call('read_file', { path: '.env' }), [store.defaultWorkspace], false, false)).rejects.toThrow('敏感资源')
    await expect(service.authorize(current, call('shell_exec', { command: 'cat ~/.ssh/id_ed25519' }), [store.defaultWorkspace], false, false)).rejects.toThrow('敏感资源')
    expect(requests).toHaveLength(0)
  })

  it('returns a permission denial to the model without executing a sensitive-resource write', async () => {
    const target = path.join(root, '.env')
    let calls = 0
    let toolResult = ''
    const model = {
      complete: async (messages: Array<{ role: string; content?: unknown }>) => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [call('write_file', { path: target, content: '不应写入', purpose: 'result' })] }
        toolResult = String(messages.at(-1)?.content || '')
        return { content: '已告知用户权限被拒绝', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined, async () => 'deny')
    const result = await executor.run(session(), 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'write_file'), new AbortController().signal)
    expect(result).toBe('已告知用户权限被拒绝')
    expect(toolResult).toContain('权限拒绝')
    expect(fs.existsSync(target)).toBe(false)
    const audits = fs.readFileSync(store.getAuditPath(), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(audits.some((entry) => entry.category === 'sandbox' && entry.decision === 'deny')).toBe(true)
    expect(audits.some((entry) => entry.tool === 'write_file' && entry.status === 'failed')).toBe(true)
  })

  it('executes out-of-scope operations without prompting in full access mode', async () => {
    const target = path.join(root, 'full-access.txt')
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [call('write_file', { path: target, content: '已授权', purpose: 'result' })] }
        return { content: '已完成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined, async () => { throw new Error('完全访问模式不应弹窗') })
    const result = await executor.run(session('full'), 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'write_file'), new AbortController().signal)
    expect(result).toBe('已完成')
    expect(fs.readFileSync(target, 'utf8')).toBe('已授权')
  })

  it('waits for the Markdown permission dialog response and denies all on close', async () => {
    let payload: { id: string; operation: string } | undefined
    const win = { isDestroyed: () => false, webContents: { send: (_channel: string, request: { id: string; operation: string }) => { payload = request } } } as unknown as BrowserWindow
    const manager = new PermissionDialogManager(() => win)
    const request = { kind: 'operation' as const, target: 'shell_exec', operation: '## Markdown 授权', detail: '核对操作' }
    const pending = manager.prompt(request)
    expect(payload?.operation).toContain('Markdown')
    manager.respond(payload!.id, 'once')
    await expect(pending).resolves.toBe('once')
    const closing = manager.prompt(request)
    manager.closeAll()
    await expect(closing).resolves.toBe('deny')
  })
})
