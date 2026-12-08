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

/**
 * Windows PowerShell 脚本落盘工具。
 *
 * Windows 10/11 自带的是 PowerShell 5.1，`-File` 在没有 BOM 时按系统 ANSI 代码页
 * 读取脚本；脚本里只要出现中文（注释、路径、提示语）就会乱码，甚至让命令本身失效。
 * 统一写入 UTF-8 BOM 后，5.1 与 7.x 都能按 UTF-8 正确解析，保证 Windows 与 mac 的
 * 中文命令、中文路径行为一致。
 */
export function withPowerShellBom(content: string): string {
  return content.startsWith('\uFEFF') ? content : `\uFEFF${content}`
}

/** 以 UTF-8 BOM 写入 PowerShell 脚本；目录需已存在。 */
export async function writePowerShellScript(file: string, content: string): Promise<void> {
  await fs.promises.writeFile(file, withPowerShellBom(content), 'utf8')
}

/** 系统自带 Windows PowerShell 的绝对路径（优先 SystemRoot，避免受 PATH 影响）。 */
export function powerShellPath(systemRoot = process.env.SystemRoot || 'C:\\Windows'): string {
  return path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}
