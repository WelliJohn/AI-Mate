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
import mammoth from 'mammoth'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { PDFParse } from 'pdf-parse'

const execFileAsync = promisify(execFile)

const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'ndjson', 'js', 'jsx', 'ts', 'tsx', 'css', 'scss', 'less', 'html', 'htm', 'xml', 'yaml', 'yml', 'toml', 'py', 'java', 'go', 'rs', 'c', 'cpp', 'h', 'hpp', 'cs', 'php', 'rb', 'swift', 'kt', 'sql', 'sh', 'bash', 'log', 'ini', 'conf', 'env', 'vue', 'properties'])

const TEXTUTIL_EXTENSIONS = new Set(['doc', 'rtf', 'odt', 'docm', 'dot', 'dotx', 'webarchive'])

async function extractWithTextUtil(target: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('/usr/bin/textutil', ['-convert', 'txt', '-stdout', target], { maxBuffer: 32 * 1024 * 1024, timeout: 30000 })
    return stdout
  } catch (error) {
    throw new Error(`无法解析 .${path.extname(target).slice(1)} 文件，可另存为 .docx 后再上传（${error instanceof Error ? error.message : 'textutil 转换失败'}）`)
  }
}

function decodeXml(value: string): string {
  return value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
}

async function extractPptx(target: string): Promise<string> {
  const archive = await JSZip.loadAsync(await fs.promises.readFile(target))
  const slides = Object.keys(archive.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => Number(a.match(/\d+/)?.[0]) - Number(b.match(/\d+/)?.[0]))
  const output: string[] = []
  for (const [index, name] of slides.entries()) {
    const xml = await archive.file(name)!.async('string')
    const text = [...xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((match) => decodeXml(match[1])).filter(Boolean).join('\n')
    output.push(`## 第 ${index + 1} 页\n${text}`)
  }
  return output.join('\n\n')
}

async function extractXlsx(target: string): Promise<string> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(target)
  const output: string[] = []
  workbook.eachSheet((sheet) => {
    output.push(`## 工作表：${sheet.name}`)
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber > 5000) return
      const values = row.cellCount > 0 ? Array.from({ length: row.cellCount }, (_, index) => row.getCell(index + 1).text) : []
      if (values.some((value) => value.trim())) output.push(values.join('\t'))
    })
  })
  return output.join('\n')
}

export interface PdfParseResult {
  text: string
  totalPages: number
  parsedPages: number
  truncated: boolean
}

export async function extractPdfTextByPage(target: string, options: { pages?: number[]; first?: number } = {}): Promise<PdfParseResult> {
  const stat = await fs.promises.stat(target)
  if (stat.size > 100 * 1024 * 1024) throw new Error('PDF 文件超过 100MB 解析上限')
  const parser = new PDFParse({ data: await fs.promises.readFile(target) })
  try {
    const pages = [...new Set((options.pages || []).filter((page) => Number.isInteger(page) && page >= 1).slice(0, 200))].sort((a, b) => a - b)
    const params: Record<string, unknown> = { lineEnforce: true, cellSeparator: '\t', pageJoiner: '' }
    if (pages.length) params.partial = pages
    else if (options.first && options.first > 0) params.first = Math.min(200, Math.trunc(options.first))
    const result = await parser.getText(params)
    const totalPages = result.total || result.pages.length
    const pureText = result.pages.map((page) => page.text.trim()).filter(Boolean).join('\n')
    const blocks = result.pages.map((page) => `--- 第 ${page.num} 页 / 共 ${totalPages} 页 ---\n${page.text.trim()}`).filter((block) => block.length > 0)
    const text = pureText ? blocks.join('\n\n').replace(/\r\n/g, '\n') : ''
    const maxChars = 100000
    const truncated = text.length > maxChars
    return { text: truncated ? text.slice(0, maxChars) : text, totalPages, parsedPages: result.pages.length, truncated }
  } finally {
    await parser.destroy()
  }
}

export async function extractDocumentText(target: string): Promise<string> {
  const extension = path.extname(target).toLowerCase().slice(1)
  const stat = await fs.promises.stat(target)
  if (stat.size > 25 * 1024 * 1024) throw new Error('附件超过 25MB 解析上限')
  let text = ''
  if (TEXT_EXTENSIONS.has(extension)) text = await fs.promises.readFile(target, 'utf8')
  else if (extension === 'docx') text = (await mammoth.extractRawText({ path: target })).value
  else if (TEXTUTIL_EXTENSIONS.has(extension)) text = await extractWithTextUtil(target)
  else if (extension === 'pptx') text = await extractPptx(target)
  else if (extension === 'xlsx' || extension === 'xlsm') text = await extractXlsx(target)
  else if (extension === 'pdf') {
    const parser = new PDFParse({ data: await fs.promises.readFile(target) })
    try { text = (await parser.getText()).text }
    finally { await parser.destroy() }
  } else if (extension === 'xls') {
    throw new Error('暂不支持老版 .xls 格式，请用 Excel 另存为 .xlsx 后再上传')
  } else if (extension === 'ppt') {
    throw new Error('暂不支持老版 .ppt 格式，请用 PowerPoint 另存为 .pptx 后再上传')
  } else {
    const content = await fs.promises.readFile(target)
    if (content.includes(0)) throw new Error(`暂不支持提取 .${extension || '未知'} 文件，可转换为文本或 Office 文档后上传`)
    text = content.toString('utf8')
  }
  if (text.includes('\0')) throw new Error('文件不是有效的文本内容')
  return text.replace(/\r\n/g, '\n').slice(0, 200000)
}
