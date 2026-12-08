/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { OcrOptions, PlatformAdapter, SandboxExecOptions, SandboxExecResult } from './types'
import { createWorkspaceTemporaryDirectory } from '../services/workspace-temp'

const execFileAsync = promisify(execFile)

/**
 * macOS 适配器：封装 Seatbelt（sandbox-exec）、Vision OCR、sips 图像转码、textutil 文档转换。
 * 逻辑从重构前的 tools/local.ts、agent/attachment-content.ts、tools/extract.ts 原样迁移，
 * 以保证既有 298 个测试与线上行为逐字节不变。
 */
export class MacAdapter implements PlatformAdapter {
  readonly platform: NodeJS.Platform = 'darwin'
  readonly hasCommandSandbox = true

  private seatbeltProfile(writableRoots: string[], readonlyRoots: string[], allowNetwork: boolean): string {
    const canonical = (root: string): string => {
      try { return fs.realpathSync(root) } catch { return path.resolve(root) }
    }
    const readOnly = new Set(readonlyRoots.map(canonical))
    const writable = [...new Set(writableRoots.map(canonical).filter((root) => !readOnly.has(root)))]
    const quote = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
    const systemReads = ['/System', '/usr', '/bin', '/sbin', '/opt', '/Library', '/private/etc', '/private/preboot', '/private/var/db', '/dev', '/Applications/AI Mate.app/Contents/Resources'].map((root) => `(subpath ${quote(root)})`).join('')
    const readable = [...writable, ...readOnly, ...systemReads]
    const readRules = readable.map((root) => `(subpath ${quote(root)})`).join('')
    const writeRules = writable.map((root) => `(subpath ${quote(root)})`).join('')
    return `(version 1)(deny default)(allow process*)(allow file-read* ${readRules})(allow file-write* ${writeRules}(literal "/dev/null")(literal "/dev/urandom"))(allow mach-lookup)(allow sysctl-read)${allowNetwork ? '(allow network*)' : ''}`
  }

  async execSandboxed(options: SandboxExecOptions): Promise<SandboxExecResult> {
    if (!fs.existsSync('/usr/bin/sandbox-exec')) {
      throw new Error('当前系统缺少命令沙箱（sandbox-exec），已阻止执行')
    }
    const profile = this.seatbeltProfile(options.writableRoots, options.readonlyRoots, options.allowNetwork)
    try {
      const { stdout, stderr } = await execFileAsync('/usr/bin/sandbox-exec', ['-p', profile, options.executable, ...options.args], {
        cwd: options.cwd,
        timeout: options.timeout,
        maxBuffer: options.maxBuffer,
        shell: false,
        signal: options.signal,
        env: options.env,
      })
      return { stdout, stderr, code: 0 }
    } catch (error) {
      const e = error as { code?: number | string; signal?: string; stdout?: string; stderr?: string }
      // 非零退出码属正常业务结果（命令本身失败），结构化返回交由上层拼提示；仅启动失败才抛。
      if (typeof e.code === 'number') return { stdout: e.stdout || '', stderr: e.stderr || '', code: e.code }
      if (options.signal?.aborted) throw new Error('任务已取消')
      if (e.signal) return { stdout: e.stdout || '', stderr: e.stderr || '', code: null, signal: e.signal }
      throw new Error('沙箱或命令启动失败，请检查运行环境')
    }
  }

  private visionOcrPath(): string {
    const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
    const candidates = [
      resourcesPath ? path.join(resourcesPath, 'vision-ocr') : '',
      path.resolve(__dirname, '../../../resources/vision-ocr'),
    ].filter(Boolean)
    const executable = candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile())
    if (!executable) throw new Error('系统 Vision OCR 组件不完整，请重新安装应用')
    return executable
  }

  async runOcr(options: OcrOptions): Promise<string> {
    const temporary = await createWorkspaceTemporaryDirectory(options.workspace, 'ocr-')
    try {
      await fs.promises.mkdir(path.join(temporary, 'cache'), { recursive: true })
      const result = await execFileAsync(this.visionOcrPath(), ['--input', options.target, ...options.pages.flatMap((page) => ['--page', String(page)])], {
        timeout: 120000,
        maxBuffer: 20 * 1024 * 1024,
        shell: false,
        signal: options.signal,
        env: { PATH: '/usr/bin:/bin', HOME: temporary, TMPDIR: temporary, XDG_CACHE_HOME: path.join(temporary, 'cache'), LANG: process.env.LANG || 'en_US.UTF-8' },
      })
      return result.stdout.trim()
    } finally {
      await fs.promises.rm(temporary, { recursive: true, force: true })
    }
  }

  async transcodeToJpeg(inputPath: string, maxEdge: number, quality: number): Promise<Buffer> {
    const temporary = await createWorkspaceTemporaryDirectory(path.dirname(inputPath), 'vision-')
    try {
      const output = path.join(temporary, 'attachment.jpg')
      await execFileAsync('/usr/bin/sips', ['-Z', String(maxEdge), '-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality), inputPath, '--out', output], {
        timeout: 30000,
        maxBuffer: 1024 * 1024,
        shell: false,
      })
      return fs.promises.readFile(output)
    } finally {
      await fs.promises.rm(temporary, { recursive: true, force: true })
    }
  }

  async convertLegacyDocument(target: string): Promise<string> {
    try {
      const { stdout } = await execFileAsync('/usr/bin/textutil', ['-convert', 'txt', '-stdout', target], {
        maxBuffer: 32 * 1024 * 1024,
        timeout: 30000,
      })
      return stdout
    } catch (error) {
      throw new Error(`无法解析 .${path.extname(target).slice(1)} 文件，可另存为 .docx 后再上传（${error instanceof Error ? error.message : 'textutil 转换失败'}）`)
    }
  }

  trustedSearchPath(): string[] {
    return [
      '/opt/homebrew/bin',
      '/opt/homebrew/opt/node/bin',
      '/usr/local/bin',
      '/usr/local/opt/node/bin',
      '/opt/local/bin',
      '/usr/bin',
      '/bin',
      '/usr/sbin',
      '/sbin',
    ]
  }

  findSystemPython(): string | null {
    for (const directory of this.trustedSearchPath()) {
      const candidate = path.join(directory, 'python3')
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate
    }
    return null
  }
}
