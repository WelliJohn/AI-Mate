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
import PDFKitDocument from 'pdfkit'
import { PDFDocument } from 'pdf-lib'
import { resolveChineseFontStack, type ChineseFontStack } from './fonts'
import { parseMarkdown, type InlineRun } from './markdown'
import { fitWithin, type ImageAsset } from './images'

interface PdfSection {
  heading: string
  content: string
  bullets?: string[]
}

export interface PdfInput {
  title: string
  sections: PdfSection[]
  rows: Array<Record<string, unknown>>
  /** 配图（已按 PNG/JPEG 解析完成）。 */
  images?: ImageAsset[]
  subtitle?: string
}

/** 导出上限：超出部分给出明确的截断提示，而不是静默丢弃。 */
export const PDF_LIMITS = {
  maxRows: 500,
  maxColumns: 6,
  maxCellLines: 4,
  maxImageWidth: 442,
  maxImageHeight: 300,
} as const

const LAYOUT = { left: 79, width: 442, top: 105, footerY: 718, bodyBottom: 700 }

/** 行距随字号自适应（比例行距），避免固定行距在放大字号后把中文裁切。 */
export function adaptiveLineGap(size: number, scale = 1): number {
  return Math.max(2, Math.round(size * 0.5 * scale))
}

/** 固定列宽：所有列等分表格宽度，正文再长也不会把列挤变形。 */
export function fixedColumnWidths(count: number, total: number): number[] {
  if (count <= 0) return []
  const width = Math.floor((total / count) * 100) / 100
  return Array.from({ length: count }, () => width)
}

/** 依据实际测量结果截断文本，末尾补省略号。 */
export function truncateMeasured(text: string, limit: number, measure: (value: string) => number): string {
  const value = String(text ?? '')
  if (limit <= 0) return ''
  if (measure(value) <= limit) return value
  const ellipsis = '…'
  let low = 0
  let high = value.length
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (measure(`${value.slice(0, middle)}${ellipsis}`) <= limit) low = middle
    else high = middle - 1
  }
  return `${value.slice(0, low)}${ellipsis}`
}

interface StyledOptions {
  x: number
  y: number
  width: number
  size: number
  scale: number
  color: string
  align?: 'left' | 'center' | 'right'
}

interface Token { text: string; run: InlineRun }

const CJK = /[\u2e80-\u9fff\u3000-\u303f\uff00-\uffef\uF900-\uFAFF]/

const CJK_RANGES = CJK.source.slice(1, -1)
/** 行切分用的全局正则：CJK 逐字、西文按连续块切分（必须全局，否则只会命中首字）。 */
const SEGMENT_PATTERN = new RegExp(`[${CJK_RANGES}]|[^${CJK_RANGES}]+`, 'g')

/** 把行内样式切成可断行的最小单元（中文逐字、西文按词、空白单独成块）。 */
export function tokenizeRuns(runs: InlineRun[]): Token[] {
  const tokens: Token[] = []
  for (const run of runs) {
    const segments = run.text.split(/(\s+)/).filter((segment) => segment !== '')
    for (const segment of segments) {
      if (/^\s+$/.test(segment)) { tokens.push({ text: segment, run }); continue }
      const pieces = segment.match(SEGMENT_PATTERN) || [segment]
      for (const piece of pieces) tokens.push({ text: piece, run })
    }
  }
  return tokens
}

class PdfWriter {
  private readonly document: InstanceType<typeof PDFKitDocument>
  private bodyFont = 'Helvetica'
  private boldFont = 'Helvetica-Bold'
  private readonly scale: number
  private truncatedCells = 0

  constructor(
    private readonly input: PdfInput,
    private readonly target: string,
    fontScale: number,
    private readonly stack: ChineseFontStack,
  ) {
    this.scale = Number.isFinite(fontScale) ? Math.max(1, Math.min(1.5, fontScale)) : 1.1
    this.document = new PDFKitDocument({
      size: 'A4',
      margins: { top: LAYOUT.top, bottom: 99, left: LAYOUT.left, right: 74 },
      bufferPages: true,
      info: { Title: input.title, Author: 'AI Mate', Creator: 'AI Mate' },
    })
    this.registerFonts()
  }

  private registerFonts(): void {
    const apply = (face: NonNullable<ChineseFontStack['regular']>, fallbackId: string, id: string) => {
      try {
        this.document.registerFont(id, face.file, face.face)
        // 立刻解析一次，字体集合（ttc）匹配失败时立刻回退，而不是排版到一半才抛错。
        this.document.font(id)
        return id
      } catch {
        try { this.document.font(fallbackId) } catch { /* 引擎兜底字体必定可用 */ }
        return null
      }
    }
    if (this.stack.regular) {
      const resolved = apply(this.stack.regular, 'Helvetica', 'CJK-Regular')
      if (resolved) this.bodyFont = resolved
    }
    if (this.stack.bold) {
      const resolved = apply(this.stack.bold, this.bodyFont, 'CJK-Bold')
      if (resolved) this.boldFont = resolved
    } else {
      this.boldFont = this.bodyFont
    }
    if (this.boldFont === 'Helvetica' && this.bodyFont === 'Helvetica') this.boldFont = 'Helvetica-Bold'
    this.document.font(this.bodyFont)
  }

  private size(base: number): number {
    return Math.round(base * this.scale * 10) / 10
  }

  private useFont(id: string, size: number, color = '#000000'): void {
    try { this.document.font(id) } catch { this.document.font(this.bodyFont) }
    this.document.fontSize(size).fillColor(color)
  }

  private measure(id: string, size: number, text: string, width: number, lineGap: number): number {
    this.useFont(id, size)
    return this.document.heightOfString(text, { width, lineGap, align: 'left' })
  }

  private ensureSpace(height: number): void {
    if (this.document.y + height > LAYOUT.bodyBottom) this.document.addPage()
  }

  /** 逐 token 排版带样式的文本，支持中英混排、行内加粗/斜体/代码与自适应行距。 */
  private writeStyled(runs: InlineRun[], options: StyledOptions): void {
    const lineGap = adaptiveLineGap(options.size, options.scale)
    const lineHeight = options.size + lineGap
    const tokens = tokenizeRuns(runs)
    let x = options.x
    let y = options.y
    let available = options.width
    const styleOf = (run: InlineRun) => (run.code ? this.bodyFont : run.bold || run.italic ? this.boldFont : this.bodyFont)
    const colorOf = (run: InlineRun) => (run.code ? '#334155' : run.link ? '#1F4E79' : options.color)
    let index = 0
    while (index < tokens.length) {
      const token = tokens[index]
      const fontId = styleOf(token.run)
      this.useFont(fontId, options.size, colorOf(token.run))
      if (token.text === '\n') {
        y += lineHeight
        x = options.x
        available = options.width
        index += 1
        continue
      }
      const tokenWidth = this.document.widthOfString(token.text)
      if (tokenWidth > available && !/^\s+$/.test(token.text) && x > options.x) {
        y += lineHeight
        x = options.x
        available = options.width
        if (y + lineHeight > LAYOUT.bodyBottom) { this.document.addPage(); y = LAYOUT.top }
        this.useFont(fontId, options.size, colorOf(token.run))
      }
      this.document.text(token.text, x, y, { lineBreak: false })
      x += tokenWidth
      available -= tokenWidth
      index += 1
    }
    this.document.y = y + lineHeight
    this.document.x = options.x
  }

  private writePlain(text: string, options: StyledOptions): void {
    const lineGap = adaptiveLineGap(options.size, options.scale)
    this.useFont(this.bodyFont, options.size, options.color)
    this.ensureSpace(this.document.heightOfString(text, { width: options.width, lineGap }) + lineHeight(options.size, lineGap))
    this.document.text(text, options.x, this.document.y, { width: options.width, lineGap, align: options.align || 'left' })
  }

  private heading(text: string, level: number): void {
    const table: Record<number, number> = { 1: 17, 2: 15, 3: 14, 4: 13 }
    const base = table[Math.min(level, 4)] || 13
    const size = this.size(level === 1 ? base + 1 : base)
    this.useFont(this.boldFont, size, level === 1 ? '#0F3D64' : '#1F2937')
    const height = this.document.heightOfString(text, { width: LAYOUT.width, lineGap: adaptiveLineGap(size, this.scale) })
    this.ensureSpace(height + this.size(10))
    this.document.text(text, LAYOUT.left, this.document.y, { width: LAYOUT.width, lineGap: adaptiveLineGap(size, this.scale) })
    this.document.y += this.size(4)
  }

  private bullet(text: string): void {
    const size = this.size(14.5)
    const lineGap = adaptiveLineGap(size, this.scale)
    const width = LAYOUT.width - 22
    this.useFont(this.bodyFont, size, '#000000')
    const height = this.document.heightOfString(text, { width, lineGap })
    this.ensureSpace(height + this.size(6))
    const y = this.document.y
    this.document.text('•', LAYOUT.left + 6, y, { lineBreak: false })
    this.document.text(text, LAYOUT.left + 22, y, { width, lineGap })
    this.document.y = y + Math.max(height, size + lineGap) + this.size(3)
  }

  private quote(runs: InlineRun[]): void {
    const size = this.size(13.5)
    const width = LAYOUT.width - 30
    const startY = this.document.y
    const before = startY
    this.writeStyled(runs, { x: LAYOUT.left + 30, y: startY, width, size, scale: this.scale, color: '#475569' })
    const after = this.document.y
    this.document.save().strokeColor('#7AA7C7').lineWidth(2)
      .moveTo(LAYOUT.left + 14, before).lineTo(LAYOUT.left + 14, after).stroke().restore()
    this.document.y = after + this.size(6)
  }

  private code(lines: string[]): void {
    const size = this.size(11.5)
    const lineGap = adaptiveLineGap(size, this.scale)
    const padding = this.size(8)
    const text = lines.join('\n')
    this.useFont(this.bodyFont, size, '#1F2937')
    const height = this.document.heightOfString(text, { width: LAYOUT.width - padding * 2, lineGap }) + padding * 2
    this.ensureSpace(height + this.size(8))
    const y = this.document.y
    this.document.save().fillColor('#F1F5F9').rect(LAYOUT.left, y, LAYOUT.width, height).fill().restore()
    this.useFont(this.bodyFont, size, '#1F2937')
    this.document.text(text, LAYOUT.left + padding, y + padding, { width: LAYOUT.width - padding * 2, lineGap })
    this.document.y = y + height + this.size(6)
  }

  private divider(): void {
    this.ensureSpace(this.size(14))
    const y = this.document.y + this.size(6)
    this.document.save().strokeColor('#CBD5E1').lineWidth(0.8)
      .moveTo(LAYOUT.left, y).lineTo(LAYOUT.left + LAYOUT.width, y).stroke().restore()
    this.document.y = y + this.size(10)
  }

  /** 真表格：固定列宽、表头重复、斑马纹、单元格截断与截断提示。 */
  private table(columns: string[], rows: unknown[][]): void {
    const visible = columns.slice(0, PDF_LIMITS.maxColumns)
    const clippedColumns = columns.length > visible.length
    const widths = fixedColumnWidths(visible.length, LAYOUT.width)
    const paddingX = this.size(5)
    const paddingY = this.size(4)
    const size = this.size(10.5)
    const lineGap = adaptiveLineGap(size, this.scale)
    const maxHeight = (size + lineGap) * PDF_LIMITS.maxCellLines

    const layoutRow = (values: string[], fontId: string, countTruncation: boolean): { height: number; texts: string[] } => {
      let height = size + lineGap + paddingY * 2
      const texts = values.map((value, index) => {
        const width = widths[index] - paddingX * 2
        const heightOf = (candidate: string) => this.measure(fontId, size, candidate, width, lineGap)
        let text = String(value)
        if (heightOf(text) > maxHeight) {
          text = truncateMeasured(String(value), maxHeight, heightOf)
          if (countTruncation) this.truncatedCells += 1
        }
        height = Math.max(height, heightOf(text) + paddingY * 2)
        return text
      })
      return { height, texts }
    }

    const paintRow = (values: string[], options: { header?: boolean; fill: string; countTruncation?: boolean }): { height: number } => {
      const fontId = options.header ? this.boldFont : this.bodyFont
      const { height, texts } = layoutRow(values, fontId, options.countTruncation !== false)
      // 跨页时先换页，表头行换页后立即重绘，保证表格在每一页都是完整的真表格。
      if (this.document.y + height > LAYOUT.bodyBottom) {
        this.document.addPage()
        if (!options.header) paintRow(visible, { header: true, fill: '#EEF3F9', countTruncation: false })
      }
      const y = this.document.y
      this.document.save().fillColor(options.fill).rect(LAYOUT.left, y, LAYOUT.width, height).fill().restore()
      let x = LAYOUT.left
      texts.forEach((text, index) => {
        this.document.save().strokeColor('#BFBFBF').lineWidth(0.5).rect(x, y, widths[index], height).stroke().restore()
        this.useFont(fontId, size, options.header ? '#0F3D64' : '#1F2937')
        this.document.text(text, x + paddingX, y + paddingY, { width: widths[index] - paddingX * 2, lineGap, align: options.header ? 'center' : 'left' })
        x += widths[index]
      })
      this.document.y = y + height
      return { height }
    }

    this.ensureSpace(size * 4)
    this.document.y += this.size(4)
    paintRow(visible, { header: true, fill: '#EEF3F9', countTruncation: false })
    const visibleRows = rows.slice(0, PDF_LIMITS.maxRows)
    visibleRows.forEach((row, index) => {
      paintRow(visible.map((column, columnIndex) => String(row[columnIndex] ?? '')), { fill: index % 2 ? '#F7FAFC' : '#FFFFFF' })
    })
    this.document.y += this.size(4)

    const notes: string[] = []
    if (clippedColumns) notes.push(`共 ${columns.length} 列，仅展示前 ${visible.length} 列`)
    if (rows.length > visibleRows.length) notes.push(`共 ${rows.length} 行，仅展示前 ${visibleRows.length} 行`)
    if (this.truncatedCells) notes.push('部分单元格内容过长，已截断并以省略号标记')
    if (notes.length) {
      const note = `（截断提示：${notes.join('；')}。完整数据请查看随附表格文件。）`
      this.useFont(this.bodyFont, this.size(8.5), '#64748B')
      this.ensureSpace(this.size(20))
      this.document.text(note, LAYOUT.left, this.document.y, { width: LAYOUT.width, lineGap: adaptiveLineGap(this.size(8.5), this.scale) })
      this.document.y += this.size(4)
    }
  }

  private markdown(source: string): void {
    for (const block of parseMarkdown(source)) {
      if (block.type === 'heading') this.heading(block.text, block.level + 1)
      else if (block.type === 'paragraph') this.writeStyled(block.runs, { x: LAYOUT.left, y: this.document.y, width: LAYOUT.width, size: this.size(14.5), scale: this.scale, color: '#000000' })
      else if (block.type === 'bullet') this.bullet(block.text)
      else if (block.type === 'quote') this.quote(block.runs)
      else if (block.type === 'code') this.code(block.lines)
      else if (block.type === 'divider') this.divider()
      else if (block.type === 'table') this.table(block.header, block.rows)
      this.document.y += this.size(3)
    }
  }

  private images(): void {
    const images = this.input.images || []
    if (!images.length) return
    this.heading('配图', 1)
    for (const image of images) {
      const box = fitWithin(image.width, image.height, PDF_LIMITS.maxImageWidth, PDF_LIMITS.maxImageHeight)
      const captionHeight = image.caption ? this.size(18) : 0
      this.ensureSpace(box.height + captionHeight + this.size(16))
      const y = this.document.y
      this.document.image(image.buffer, LAYOUT.left, y, { width: box.width, height: box.height })
      this.document.y = y + box.height + this.size(4)
      if (image.caption) {
        this.useFont(this.bodyFont, this.size(9.5), '#64748B')
        this.document.text(image.caption, LAYOUT.left, this.document.y, { width: box.width, align: 'center' })
        this.document.y += this.size(8)
      }
      this.document.y += this.size(6)
    }
  }

  private decoratePages(): void {
    const range = this.document.bufferedPageRange()
    for (let index = range.start; index < range.start + range.count; index += 1) {
      this.document.switchToPage(index)
      if (index > range.start) {
        this.useFont(this.bodyFont, this.size(8), '#64748B')
        this.document.text(this.input.title, LAYOUT.left, 32, { width: LAYOUT.width, align: 'right', lineBreak: false })
        this.document.save().strokeColor('#CBD5E1').lineWidth(0.6)
          .moveTo(LAYOUT.left, 52).lineTo(LAYOUT.left + LAYOUT.width, 52).stroke().restore()
      }
      const label = `第 ${index + 1} 页 / 共 ${range.count} 页`
      this.useFont(this.bodyFont, this.size(8.5), '#64748B')
      this.document.text(label, LAYOUT.left, LAYOUT.footerY, { width: LAYOUT.width, align: 'center', lineBreak: false })
    }
  }

  async run(): Promise<void> {
    const output = fs.createWriteStream(this.target)
    this.document.pipe(output)
    const size = this.size(21)
    this.useFont(this.boldFont, size, '#0F3D64')
    this.document.text(this.input.title, LAYOUT.left, this.document.y, { width: LAYOUT.width, align: 'center', lineGap: adaptiveLineGap(size, this.scale) })
    this.document.y += this.size(6)
    if (this.input.subtitle) {
      this.useFont(this.bodyFont, this.size(10.5), '#64748B')
      this.document.text(this.input.subtitle, LAYOUT.left, this.document.y, { width: LAYOUT.width, align: 'center' })
      this.document.y += this.size(6)
    }
    this.document.y += this.size(8)
    for (const section of this.input.sections) {
      if (section.heading) this.heading(section.heading, 1)
      if (section.content) this.markdown(section.content)
      for (const item of section.bullets ?? []) this.bullet(item)
      this.document.y += this.size(8)
    }
    this.images()
    const rows = this.input.rows
    if (rows.length) {
      const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))]
      if (columns.length) {
        this.heading('数据明细', 1)
        this.table(columns, rows.map((row) => columns.map((key) => row[key])))
      }
    }
    this.decoratePages()
    this.document.end()
    await new Promise<void>((resolve, reject) => {
      output.on('finish', resolve)
      output.on('error', reject)
      this.document.on('error', reject)
    })
  }
}

function lineHeight(size: number, lineGap: number): number {
  return size + lineGap
}

export async function createPdf(input: PdfInput, target: string, fontScale = 1.1): Promise<void> {
  const writer = new PdfWriter(input, target, fontScale, resolveChineseFontStack())
  await writer.run()
}

function preparePdfOutput(target: string, sources: string[]): void {
  if (path.extname(target).toLowerCase() !== '.pdf') throw new Error('输出文件必须使用 .pdf 扩展名')
  if (sources.some((source) => path.resolve(source) === path.resolve(target))) throw new Error('输出路径不能与输入文件相同，请保留原文件')
  fs.mkdirSync(path.dirname(target), { recursive: true })
}

export async function mergePdfs(sources: string[], target: string): Promise<void> {
  if (sources.length < 2 || sources.length > 20) throw new Error('PDF 合并需要 2 至 20 个输入文件')
  preparePdfOutput(target, sources)
  const merged = await PDFDocument.create()
  for (const source of sources) {
    const document = await PDFDocument.load(await fs.promises.readFile(source))
    const pages = await merged.copyPages(document, document.getPageIndices())
    for (const page of pages) merged.addPage(page)
  }
  merged.setCreator('AI Mate')
  merged.setProducer('AI Mate')
  await fs.promises.writeFile(target, await merged.save())
}

export async function extractPdfPages(source: string, pages: number[], target: string): Promise<void> {
  if (!pages.length || pages.length > 500) throw new Error('请选择 1 至 500 个 PDF 页面')
  preparePdfOutput(target, [source])
  const document = await PDFDocument.load(await fs.promises.readFile(source))
  const pageCount = document.getPageCount()
  const indices = [...new Set(pages)].map((page) => {
    if (!Number.isInteger(page) || page < 1 || page > pageCount) throw new Error(`PDF 页码必须是 1 至 ${pageCount} 的整数`)
    return page - 1
  })
  const extracted = await PDFDocument.create()
  const copied = await extracted.copyPages(document, indices)
  for (const page of copied) extracted.addPage(page)
  extracted.setCreator('AI Mate')
  extracted.setProducer('AI Mate')
  await fs.promises.writeFile(target, await extracted.save())
}
