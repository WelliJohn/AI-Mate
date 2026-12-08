/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type { OcrOptions, PlatformAdapter, SandboxExecOptions, SandboxExecResult } from './types'
import { transcodeJpegWindows } from './windows-image'
import { convertLegacyDocumentWindows } from './windows-documents'

const execFileAsync = promisify(execFile)

/**
 * Linux 适配器。社区桌面端主要交付 mac/Windows，此处提供可运行的最小对齐：
 *  - 命令以参数数组直跑（shell:false），无 Seatbelt，hasCommandSandbox=false，依赖上层白名单约束；
 *  - 图像转码与遗留文档复用纯 JS 实现；
 *  - 本机 OCR 无统一系统组件，明确报错并引导改用视觉模型（上层会自动 fallback 到多模态识图）。
 */
export class LinuxAdapter implements PlatformAdapter {
  readonly platform: NodeJS.Platform = 'linux'
  readonly hasCommandSandbox = false

  async execSandboxed(options: SandboxExecOptions): Promise<SandboxExecResult> {
    try {
      const { stdout, stderr } = await execFileAsync(options.executable, options.args, {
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
      if (typeof e.code === 'number') return { stdout: e.stdout || '', stderr: e.stderr || '', code: e.code }
      if (options.signal?.aborted) throw new Error('任务已取消')
      if (e.signal) return { stdout: e.stdout || '', stderr: e.stderr || '', code: null, signal: e.signal }
      throw new Error('命令启动失败，请检查运行环境')
    }
  }

  async runOcr(_options: OcrOptions): Promise<string> {
    throw new Error('Linux 版未内置本机 OCR，将自动改用视觉模型识别；如确需离线 OCR，请安装 tesseract')
  }

  async transcodeToJpeg(inputPath: string, maxEdge: number, quality: number): Promise<Buffer> {
    return transcodeJpegWindows(inputPath, maxEdge, quality)
  }

  async convertLegacyDocument(target: string): Promise<string> {
    return convertLegacyDocumentWindows(target)
  }

  trustedSearchPath(): string[] {
    return ['/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin', '/opt/bin']
  }

  findSystemPython(): string | null {
    for (const directory of this.trustedSearchPath()) {
      const candidate = path.join(directory, 'python3')
      if (fs.existsSync(candidate)) return candidate
    }
    return null
  }
}
