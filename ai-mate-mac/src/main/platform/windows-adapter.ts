/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { OcrOptions, PlatformAdapter, SandboxExecOptions, SandboxExecResult } from './types'
import { runWindowsOcr } from './windows-ocr'
import { convertLegacyDocumentWindows } from './windows-documents'
import { transcodeJpegWindows } from './windows-image'

const execFileAsync = promisify(execFile)

/**
 * Windows 适配器。
 *
 * 安全取舍（无第三方内核驱动、保持纯 JS 可构建的前提下对齐 mac 语义）：
 *  - 命令执行始终以参数数组 + shell:false 启动，绝不拼 cmd 字符串，杜绝命令注入；
 *    工作目录锁定授权工作区，环境变量白名单注入。Seatbelt 等价的内核文件系统沙箱在
 *    Windows 上需驱动，故 hasCommandSandbox=false，改由上层命令白名单 + 高风险拦截 +
 *    超时 + 输出上限 + 工作区写入边界构成应用层约束。
 *  - OCR 走系统内置 Windows.Media.Ocr（WinRT），离线、免安装、支持中英文。
 *  - 图像转码用纯 JS 的 jimp（MIT），遗留文档用纯 JS 解析，均不依赖外部 exe。
 */
export class WindowsAdapter implements PlatformAdapter {
  readonly platform: NodeJS.Platform = 'win32'
  readonly hasCommandSandbox = false

  async execSandboxed(options: SandboxExecOptions): Promise<SandboxExecResult> {
    try {
      const { stdout, stderr } = await execFileAsync(options.executable, options.args, {
        cwd: options.cwd,
        timeout: options.timeout,
        maxBuffer: options.maxBuffer,
        // 关键：不经过 cmd.exe 解释，参数原样传递。
        shell: false,
        windowsVerbatimArguments: false,
        signal: options.signal,
        env: options.env,
      })
      return { stdout, stderr, code: 0 }
    } catch (error) {
      const e = error as { code?: number | string; signal?: string; stdout?: string; stderr?: string }
      // 非零退出码是命令本身的正常业务结果，结构化返回交由上层拼提示；仅启动失败才抛。
      if (typeof e.code === 'number') return { stdout: e.stdout || '', stderr: e.stderr || '', code: e.code }
      if (options.signal?.aborted) throw new Error('任务已取消')
      if (e.signal) return { stdout: e.stdout || '', stderr: e.stderr || '', code: null, signal: e.signal }
      throw new Error('命令启动失败，请检查运行环境（可执行文件是否存在、是否被安全策略拦截）')
    }
  }

  async runOcr(options: OcrOptions): Promise<string> {
    return runWindowsOcr(options)
  }

  async transcodeToJpeg(inputPath: string, maxEdge: number, quality: number): Promise<Buffer> {
    return transcodeJpegWindows(inputPath, maxEdge, quality)
  }

  async convertLegacyDocument(target: string): Promise<string> {
    return convertLegacyDocumentWindows(target)
  }

  trustedSearchPath(): string[] {
    // 不继承宿主 PATH，仅纳入系统可信目录与常见运行时安装位置。
    const systemRoot = process.env.SystemRoot || 'C:\\Windows'
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files'
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
    const localAppData = process.env.LOCALAPPDATA || ''
    return [
      `${systemRoot}\\System32`,
      systemRoot,
      `${systemRoot}\\System32\\WindowsPowerShell\\v1.0`,
      `${programFiles}\\nodejs`,
      `${programFilesX86}\\nodejs`,
      localAppData ? `${localAppData}\\Programs\\Python` : '',
      `${programFiles}\\Git\\cmd`,
      `${programFiles}\\Git\\bin`,
    ].filter(Boolean)
  }
}
