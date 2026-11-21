import fs from 'node:fs'
import path from 'node:path'
import mammoth from 'mammoth'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import WordExtractor from 'word-extractor'
import { PDFParse } from 'pdf-parse'

const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'ndjson', 'js', 'jsx', 'ts', 'tsx', 'css', 'scss', 'less', 'html', 'htm', 'xml', 'yaml', 'yml', 'toml', 'py', 'java', 'go', 'rs', 'c', 'cpp', 'h', 'hpp', 'cs', 'php', 'rb', 'swift', 'kt', 'sql', 'sh', 'bash', 'ps1', 'cmd', 'bat', 'log', 'ini', 'conf', 'env', 'vue', 'properties'])

const WORD_EXTENSIONS = new Set(['doc', 'docm', 'dot', 'dotx'])

async function extractWord(target: string): Promise<string> {
  try {
    const document = await new WordExtractor().extract(target)
    return [document.getBody(), document.getFootnotes(), document.getEndnotes()].filter(Boolean).join('\n')
  } catch (error) {
    throw new Error(`无法解析 .${path.extname(target).slice(1)} 文件，可另存为 .docx 后再上传（${error instanceof Error ? error.message : 'Word 转换失败'}）`)
  }
}

function extractRtf(content: string): string {
  const output: string[] = []
  const stack: Array<{ skip: boolean; uc: number }> = []
  const destinations = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'themedata', 'xmlnstbl', 'datastore', 'private', 'annotation'])
  let skip = false
  let uc = 1
  for (let index = 0; index < content.length; index += 1) {
    const character = content[index]
    if (character === '{') { stack.push({ skip, uc }); continue }
    if (character === '}') { const previous = stack.pop(); if (previous) { skip = previous.skip; uc = previous.uc }; continue }
    if (character !== '\\') { if (!skip && character !== '\r' && character !== '\n') output.push(character); continue }
    const next = content[++index]
    if (!next) break
    if (next === '\\' || next === '{' || next === '}') { if (!skip) output.push(next); continue }
    if (next === "'") { if (!skip) output.push(String.fromCharCode(Number.parseInt(content.slice(index + 1, index + 3), 16) || 0)); index += 2; continue }
    const match = content.slice(index + 1).match(/^([a-z]+)(-?\d+)? ?/i)
    if (!match) continue
    const word = match[1].toLowerCase()
    const value = match[2] === undefined ? undefined : Number(match[2])
    index += match[0].length
    if (destinations.has(word)) { skip = true; continue }
    if (skip) continue
    if (word === 'uc' && value !== undefined) uc = Math.max(0, value)
    else if (word === 'u' && value !== undefined) { output.push(String.fromCodePoint(value < 0 ? value + 65536 : value)); index += uc }
    else if (['par', 'line', 'row', 'sect'].includes(word)) output.push('\n')
    else if (word === 'tab' || word === 'cell') output.push('\t')
    else if (word === 'emdash') output.push('—')
    else if (word === 'endash') output.push('–')
    else if (word === 'bullet') output.push('•')
  }
  return output.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

async function extractOdt(target: string): Promise<string> {
  const archive = await JSZip.loadAsync(await fs.promises.readFile(target))
  const entry = archive.file('content.xml')
  if (!entry) throw new Error('ODT 文件缺少正文内容')
  const xml = await entry.async('string')
  const paragraphs = [...xml.matchAll(/<text:(?:p|h)(?:\s[^>]*)?>[\s\S]*?<\/text:(?:p|h)>/g)].map((match) => decodeXml(match[0].replace(/<text:tab[^>]*\/>/g, '\t').replace(/<text:line-break[^>]*\/>/g, '\n').replace(/<[^>]+>/g, '')).trim()).filter(Boolean)
  return paragraphs.join('\n')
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
  else if (WORD_EXTENSIONS.has(extension)) text = await extractWord(target)
  else if (extension === 'rtf') text = extractRtf(await fs.promises.readFile(target, 'latin1'))
  else if (extension === 'odt') text = await extractOdt(target)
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
