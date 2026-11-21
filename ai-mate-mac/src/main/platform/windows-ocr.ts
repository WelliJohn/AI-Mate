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
import type { OcrOptions } from './types'
import { createWorkspaceTemporaryDirectory } from '../services/workspace-temp'
import { buildWindowsOcrScript } from './windows-ocr-ps'

const execFileAsync = promisify(execFile)

function powerShellPath(): string {
  const systemRoot = process.env.SystemRoot || 'C:\\Windows'
  return path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

/**
 * 在 Windows 上执行内置 WinRT OCR。
 * 脚本写入临时 .ps1 文件后以 -File 方式运行，避免长命令行与引号转义问题；
 * 临时目录在结束后清理。输出为单行 JSON，形状与 mac vision-ocr 对齐。
 */
export async function runWindowsOcr(options: OcrOptions): Promise<string> {
  const temporary = await createWorkspaceTemporaryDirectory(options.workspace, 'ocr-')
  try {
    const scriptPath = path.join(temporary, 'ocr.ps1')
    await fs.promises.writeFile(scriptPath, buildWindowsOcrScript(options.target, options.pages), 'utf8')
    const { stdout } = await execFileAsync(
      powerShellPath(),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      {
        timeout: 120000,
        maxBuffer: 20 * 1024 * 1024,
        shell: false,
        signal: options.signal,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      },
    )
    const trimmed = stdout.trim()
    if (!trimmed) throw new Error('Windows OCR 未返回内容')
    return trimmed
  } catch (error) {
    throw new Error(`Windows 本机 OCR 失败：${error instanceof Error ? error.message : String(error)}`)
  } finally {
    await fs.promises.rm(temporary, { recursive: true, force: true })
  }
}
