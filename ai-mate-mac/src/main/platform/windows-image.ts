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
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Jimp } from 'jimp'
import { createWorkspaceTemporaryDirectory } from '../services/workspace-temp'

const execFileAsync = promisify(execFile)

/** jimp 纯 JS 可解码的格式；其余格式（HEIC/HEIF/WEBP 等）走系统 WIC 兜底。 */
const JIMP_SUPPORTED = new Set(['.png', '.jpg', '.jpeg', '.bmp', '.gif', '.tif', '.tiff'])

/**
 * Windows 上用纯 JS 的 jimp 替代 mac 的 sips：读取图片，按最长边等比缩放，
 * 输出基线 JPEG Buffer 供多模态模型使用。
 *
 * jimp 不支持 HEIC/HEIF/WEBP（iPhone 照片、网页截图的常见格式），此时回退到
 * Windows 内置 WIC（Windows Imaging Component）——通过 PowerShell 加载
 * System.Windows.Media.Imaging 解码并另存为 PNG，再交给 jimp 统一缩放，
 * 全流程离线、无第三方依赖。
 */
export async function transcodeJpegWindows(inputPath: string, maxEdge: number, quality: number): Promise<Buffer> {
  const ext = path.extname(inputPath).toLowerCase()
  let decodePath = inputPath
  let temporary: string | null = null
  try {
    if (!JIMP_SUPPORTED.has(ext)) {
      temporary = await wicDecodeToPng(inputPath)
      decodePath = temporary
    }
    let image: Awaited<ReturnType<typeof Jimp.read>>
    try {
      image = await Jimp.read(decodePath)
    } catch (error) {
      throw new Error(`图片解码失败（Windows 内置转码支持 PNG/JPG/BMP/GIF/TIFF，以及经 WIC 兜底的 HEIC/WEBP）：${error instanceof Error ? error.message : String(error)}`)
    }
    image.scaleToFit({ w: maxEdge, h: maxEdge })
    const buffer = await image.getBuffer('image/jpeg', { quality })
    if (buffer.length > 20 * 1024 * 1024) throw new Error('图片压缩后仍超过视觉解析大小上限')
    return buffer
  } finally {
    if (temporary) await fs.promises.rm(temporary, { recursive: true, force: true })
  }
}

/**
 * 调用 Windows WIC 把 jimp 不支持的图片解码为 PNG。
 * 脚本写入临时 .ps1 后以 -File 运行，避免命令行长度与引号转义问题。
 * 仅在 win32 平台有 PowerShell 时可用；失败时抛出带格式指引的错误。
 */
async function wicDecodeToPng(inputPath: string): Promise<string> {
  const temporary = await createWorkspaceTemporaryDirectory(path.dirname(inputPath), 'wic-')
  const output = path.join(temporary, 'decoded.png')
  const scriptPath = path.join(temporary, 'decode.ps1')
  const escapedInput = inputPath.replace(/'/g, "''")
  const escapedOutput = output.replace(/'/g, "''")
  // WIC 由 WPF 的 BitmapDecoder 封装，系统随 .NET Framework 自带，支持 HEIF（需装 HEIF 扩展）/WEBP（需扩展）/RAW 等。
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName PresentationCore',
    'Add-Type -AssemblyName WindowsBase',
    `$source = '${escapedInput}'`,
    `$target = '${escapedOutput}'`,
    '$stream = [System.IO.File]::OpenRead($source)',
    'try {',
    '  $decoder = [System.Windows.Media.Imaging.BitmapDecoder]::Create($stream, [System.Windows.Media.Imaging.BitmapCreateOptions]::None, [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad)',
    '  $frame = $decoder.Frames[0]',
    '  $encoder = New-Object System.Windows.Media.Imaging.PngBitmapEncoder',
    '  $encoder.Frames.Add($frame)',
    '  $out = [System.IO.File]::Create($target)',
    '  try { $encoder.Save($out) } finally { $out.Dispose() }',
    '} finally { $stream.Dispose() }',
  ].join(os.EOL) + os.EOL
  await fs.promises.writeFile(scriptPath, script, 'utf8')
  const systemRoot = process.env.SystemRoot || 'C:\\Windows'
  const powershell = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  try {
    await execFileAsync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], {
      timeout: 60000,
      maxBuffer: 2 * 1024 * 1024,
      shell: false,
    })
  } catch (error) {
    throw new Error(`系统 WIC 解码失败（HEIC/WEBP 需在 Windows 安装对应图像扩展，或先另存为 PNG/JPG）：${error instanceof Error ? error.message : String(error)}`)
  }
  if (!fs.existsSync(output)) throw new Error('系统 WIC 解码未产出图片，请先把图片另存为 PNG/JPG 后重试')
  return temporary
}
