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
import type { ModelClient } from './model'
import { executeLocalTool } from '../tools/local'
import { createWorkspaceTemporaryDirectory } from '../services/workspace-temp'

const execFileAsync = promisify(execFile)
const imageExtensions = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tiff', 'tif', 'heic', 'heif'])

export function isImageAttachment(filePath: string): boolean {
  return imageExtensions.has(path.extname(filePath).toLowerCase().slice(1))
}

export function shouldIncludeWorkspace(input: string): boolean {
  const excluded = /(?:不需要|不用|不要|无需|禁止|避免|排除|不读取|不检索|不核对|不结合|不使用).{0,20}(?:工作区|工作目录|项目文件|项目代码|其他文件|其它文件|历史文件|workspace|codebase)/i.test(input)
  if (excluded) return false
  return /工作区|工作目录|项目文件|项目代码|项目资料|项目代码库|当前项目|代码库|仓库|其他文件|其它文件|全部文件|所有文件|历史文件|历史资料|历史日期|当前文件夹|指定文件夹|目录(?:中|下|内)的|\bworkspace\b|\bcodebase\b|\brepository\b|project files/i.test(input)
}

export function parseVisionOcrText(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { text?: unknown; pages?: Array<{ text?: unknown }> }
    if (typeof parsed.text === 'string' && parsed.text.trim()) return parsed.text.trim()
    if (Array.isArray(parsed.pages)) return parsed.pages.map((page) => typeof page.text === 'string' ? page.text.trim() : '').filter(Boolean).join('\n\n').trim()
    return ''
  } catch {
    return raw.trim()
  }
}

async function prepareVisionImage(target: string, workspace: string): Promise<{ data: string; mimeType: string }> {
  const temporary = await createWorkspaceTemporaryDirectory(workspace, 'vision-')
  try {
    const output = path.join(temporary, 'attachment.jpg')
    await execFileAsync('/usr/bin/sips', ['-Z', '2048', '-s', 'format', 'jpeg', '-s', 'formatOptions', '85', target, '--out', output], { timeout: 30000, maxBuffer: 1024 * 1024, shell: false })
    const stat = await fs.promises.stat(output)
    if (stat.size > 20 * 1024 * 1024) throw new Error('图片压缩后仍超过视觉解析大小上限')
    return { data: (await fs.promises.readFile(output)).toString('base64'), mimeType: 'image/jpeg' }
  } finally {
    await fs.promises.rm(temporary, { recursive: true, force: true })
  }
}

export async function ocrImage(target: string, workspace: string, roots: string[], signal?: AbortSignal): Promise<string> {
  const result = await executeLocalTool('ocr_document', { path: target }, { workspace, roots, allowShell: false, signal })
  return parseVisionOcrText(result)
}

export async function visionImage(target: string, model: ModelClient, workspace: string, signal?: AbortSignal): Promise<string> {
  const image = await prepareVisionImage(target, workspace)
  return model.describeImage(image, '请解析这张图片。先逐字提取所有可见文字，再简要说明照片、图表或表格中的关键内容和数据。只输出可用于后续问答的事实，不要猜测看不清的内容；无法辨认的位置标注为[无法辨认]。', signal)
}

interface ImageExtractionResult {
  text: string
  method: 'ocr' | 'vision' | 'none'
  warning?: string
}

export async function extractImageContent(target: string, options: {
  ocr: () => Promise<string>
  vision: () => Promise<string>
  onFallback?: () => void
}): Promise<ImageExtractionResult> {
  let ocrError = ''
  try {
    const text = (await options.ocr()).trim()
    if (text) return { text, method: 'ocr' }
  } catch (error) {
    ocrError = error instanceof Error ? error.message : String(error)
  }
  options.onFallback?.()
  try {
    const text = (await options.vision()).trim()
    if (text) return { text, method: 'vision' }
    return { text: '', method: 'none', warning: 'OCR 与视觉模型均未提取到可用内容' }
  } catch (error) {
    const visionError = error instanceof Error ? error.message : String(error)
    return { text: '', method: 'none', warning: `OCR 未能提取内容${ocrError ? `（${ocrError.slice(0, 160)}）` : ''}；视觉解析失败（${visionError.slice(0, 160)}）` }
  }
}
