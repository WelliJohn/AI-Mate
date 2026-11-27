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
import { AlignmentType, BorderStyle, Document, HeadingLevel, LineRuleType, Packer, Paragraph, PatchType, ShadingType, Table, TableCell, TableLayoutType, TableRow, TextRun, VerticalAlignTable, WidthType, patchDocument } from 'docx'
import PptxGenJS from 'pptxgenjs'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { resolveAuthorizedPath } from '../services/security'
import { createPdf } from './pdf'
import { docxFontStack, DOCX_CJK_FONTS, type DocxFontRole } from './fonts'
import { parseMarkdown, type InlineRun } from './markdown'
import { loadDocumentImages, type ImageAsset } from './images'
import { buildPresentation } from './pptx-engine'

interface SectionInput {
  heading?: string
  content?: string
  bullets?: string[]
}

export interface DocumentInput {
  title?: string
  filename?: string
  format?: 'docx' | 'pptx' | 'xlsx' | 'pdf' | 'md'
  sections?: SectionInput[]
  rows?: Array<Record<string, unknown>>
  /** 封面/首页副标题。 */
  subtitle?: string
  /** 配图（PDF / PPTX）：工作区内的图片路径或 data URL。 */
  images?: unknown[]
}

function decodeXml(value: string): string {
  return value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
}

function encodeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

function replaceXmlText(xml: string, find: string, replacement: string): { value: string; count: number } {
  let count = 0
  const value = xml.replace(/<a:p(?:\s[^>]*)?>[\s\S]*?<\/a:p>/g, (paragraph) => {
    const expression = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g
    const nodes = [...paragraph.matchAll(expression)]
    if (!nodes.length) return paragraph
    const texts = nodes.map((node) => decodeXml(node[1]))
    let searchFrom = 0
    while (searchFrom <= texts.join('').length) {
      const combined = texts.join('')
      const start = combined.indexOf(find, searchFrom)
      if (start < 0) break
      const end = start + find.length - 1
      const locate = (position: number) => {
        let cursor = 0
        for (let index = 0; index < texts.length; index += 1) {
          if (position < cursor + texts[index].length) return { index, offset: position - cursor }
          cursor += texts[index].length
        }
        return { index: texts.length - 1, offset: texts[texts.length - 1].length }
      }
      const first = locate(start)
      const last = locate(end)
      if (first.index === last.index) texts[first.index] = `${texts[first.index].slice(0, first.offset)}${replacement}${texts[first.index].slice(last.offset + 1)}`
      else {
        texts[first.index] = `${texts[first.index].slice(0, first.offset)}${replacement}`
        for (let index = first.index + 1; index < last.index; index += 1) texts[index] = ''
        texts[last.index] = texts[last.index].slice(last.offset + 1)
      }
      count += 1
      searchFrom = start + replacement.length
    }
    let index = 0
    return paragraph.replace(expression, (whole) => {
      const opening = whole.indexOf('>') + 1
      const closing = whole.lastIndexOf('</')
      const text = encodeXml(texts[index])
      index += 1
      return `${whole.slice(0, opening)}${text}${whole.slice(closing)}`
    })
  })
  return { value, count }
}

function normalizeList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    const source = value.trim()
    if (!source) return []
    try {
      const parsed = JSON.parse(source) as unknown
      if (Array.isArray(parsed)) return parsed
      if (parsed && typeof parsed === 'object') return [parsed]
    } catch { return [value] }
    return [value]
  }
  return value && typeof value === 'object' ? [value] : []
}

interface NormalizedSection {
  heading: string
  content: string
  bullets: string[]
}

function parseStructured(value: unknown): unknown {
  let current = value
  for (let depth = 0; depth < 3 && typeof current === 'string'; depth += 1) {
    const source = current.trim()
    if (!source || !['{', '[', '"'].includes(source[0])) break
    try { current = JSON.parse(source) as unknown } catch { break }
  }
  return current
}

function readableContent(value: unknown): string {
  const parsed = parseStructured(value)
  if (parsed === undefined || parsed === null) return ''
  if (typeof parsed === 'string') return parsed
  if (typeof parsed === 'number' || typeof parsed === 'boolean' || typeof parsed === 'bigint') return String(parsed)
  if (Array.isArray(parsed)) return parsed.map((item) => readableContent(item)).filter(Boolean).join('\n')
  if (typeof parsed === 'object') return Object.entries(parsed as Record<string, unknown>).map(([key, item]) => `${key}: ${readableContent(item)}`).join('\n')
  return String(parsed)
}

function normalizeSections(input: unknown): NormalizedSection[] {
  const visit = (value: unknown, fallbackHeading = '', depth = 0): NormalizedSection[] => {
    if (depth > 20) return []
    const parsed = parseStructured(value)
    if (Array.isArray(parsed)) return parsed.flatMap((item, index) => visit(item, index === 0 ? fallbackHeading : '', depth + 1))
    if (!parsed || typeof parsed !== 'object') {
      const content = readableContent(parsed)
      return content.trim() ? [{ heading: fallbackHeading, content, bullets: [] }] : []
    }
    const record = parsed as Record<string, unknown>
    const rawContent = record.content ?? record.text ?? record.body ?? record.summary ?? record.paragraph
    if (rawContent === undefined && record.sections !== undefined) return visit(record.sections, readableContent(record.heading || record.title || fallbackHeading), depth + 1)
    const heading = readableContent(record.heading || record.title || fallbackHeading)
    const bullets = normalizeList(record.bullets ?? record.points ?? record.items).map((item) => readableContent(item)).filter(Boolean)
    const structuredContent = parseStructured(rawContent)
    if (structuredContent && typeof structuredContent === 'object') {
      const nested = visit(structuredContent, heading, depth + 1)
      if (nested.length && bullets.length) nested[0].bullets = [...nested[0].bullets, ...bullets]
      if (nested.length) return nested
    }
    let content = structuredContent && typeof structuredContent === 'object' ? '' : readableContent(structuredContent)
    if (rawContent === undefined) {
      const entries = Object.entries(record).filter(([key]) => !['heading', 'title', 'bullets', 'points', 'items', 'sections'].includes(key))
      content = entries.map(([key, item]) => `${key}: ${readableContent(item)}`).join('\n')
    }
    return heading || content.trim() || bullets.length ? [{ heading, content, bullets }] : []
  }
  return visit(input).slice(0, 100).map((section) => ({
    heading: section.heading.slice(0, 300),
    content: section.content.slice(0, 50000),
    bullets: section.bullets.slice(0, 100).map((item) => item.slice(0, 2000)),
  }))
}

/**
 * 行距令牌：Word 使用 `auto` 行距规则（1.5 / 1.25 倍），行高随字号自适应缩放。
 * 旧实现用固定磅值 + exact 规则，字号放大后中文会被上沿裁切。
 */
const LINE_SPACING = { body: 360, heading: 320, compact: 300 } as const

/** 跨平台字体栈：拉丁字体 + Office 双端内置中文字体（宋体/黑体/仿宋/楷体）。 */
function runFont(role: DocxFontRole): { ascii: string; hAnsi: string; cs: string; eastAsia: string } {
  return docxFontStack(role)
}

/** 代码片段：等宽拉丁字体 + 中文回退到正文中文字体。 */
const CODE_FONT = { ascii: 'Consolas', hAnsi: 'Consolas', cs: 'Consolas', eastAsia: DOCX_CJK_FONTS.body }

const HEADING_LEVELS = [
  HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6,
] as const

function headingLevel(level: number): (typeof HEADING_LEVELS)[number] {
  return HEADING_LEVELS[Math.min(Math.max(level, 1), 6) - 1]
}

function tableCell(value: unknown, isHeader: boolean, scaleWord: (size: number) => number): TableCell {
  return new TableCell({
    shading: { type: ShadingType.CLEAR, fill: isHeader ? 'F2F2F2' : 'FFFFFF' },
    margins: { top: 120, bottom: 120, left: 140, right: 140 },
    verticalAlign: VerticalAlignTable.CENTER,
    children: [new Paragraph({
      spacing: { after: 0, line: LINE_SPACING.compact, lineRule: LineRuleType.AUTO },
      children: [new TextRun({ text: readableContent(value), font: runFont(isHeader ? 'heading' : 'body'), bold: isHeader, size: scaleWord(21), color: '000000' })],
    })],
  })
}

function buildTable(header: string[], body: unknown[][], scaleWord: (size: number) => number): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.AUTOFIT,
    rows: [
      new TableRow({ tableHeader: true, cantSplit: true, children: header.map((key) => tableCell(key, true, scaleWord)) }),
      ...body.map((row) => new TableRow({ cantSplit: true, children: row.map((value) => tableCell(value, false, scaleWord)) })),
    ],
  })
}

function inlineTextRuns(runs: InlineRun[], role: DocxFontRole, scaleWord: (size: number) => number): TextRun[] {
  return runs.map((run) => new TextRun({
    text: run.text,
    font: run.code ? CODE_FONT : runFont(role),
    bold: run.bold || undefined,
    italics: run.italic || undefined,
    color: run.link ? '1F4E79' : '000000',
    size: scaleWord(role === 'quote' ? 27 : 29),
  }))
}

/**
 * Markdown 原生渲染：标题转 Word 标题样式、加粗/斜体转字符样式、列表转项目符号、
 * 代码转等宽底纹段落、表格转真实 Word 表格，不再把 `#`、`**` 这些标记原样写进文档。
 */
function markdownChildren(source: string, scaleWord: (size: number) => number): Array<Paragraph | Table> {
  const children: Array<Paragraph | Table> = []
  for (const block of parseMarkdown(source)) {
    if (block.type === 'heading') {
      children.push(new Paragraph({
        heading: headingLevel(block.level + 1),
        keepNext: true,
        spacing: { before: 240, after: 120, line: LINE_SPACING.heading, lineRule: LineRuleType.AUTO },
        children: [new TextRun({ text: block.text, font: runFont('heading'), bold: true, size: scaleWord(27), color: '000000' })],
      }))
    } else if (block.type === 'paragraph') {
      children.push(new Paragraph({
        alignment: AlignmentType.JUSTIFIED,
        indent: { firstLine: 580 },
        spacing: { after: 0, line: LINE_SPACING.body, lineRule: LineRuleType.AUTO },
        children: inlineTextRuns(block.runs, 'body', scaleWord),
      }))
    } else if (block.type === 'bullet') {
      children.push(new Paragraph({
        bullet: { level: 0 },
        spacing: { after: 0, line: LINE_SPACING.body, lineRule: LineRuleType.AUTO },
        children: inlineTextRuns(block.runs, 'body', scaleWord),
      }))
    } else if (block.type === 'quote') {
      children.push(new Paragraph({
        indent: { left: 560, right: 280 },
        spacing: { after: 80, line: LINE_SPACING.body, lineRule: LineRuleType.AUTO },
        children: inlineTextRuns(block.runs, 'quote', scaleWord),
      }))
    } else if (block.type === 'code') {
      for (const line of block.lines) {
        children.push(new Paragraph({
          shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
          spacing: { after: 0, line: LINE_SPACING.compact, lineRule: LineRuleType.AUTO },
          children: [new TextRun({ text: line || ' ', font: CODE_FONT, size: scaleWord(21), color: '1F2937' })],
        }))
      }
    } else if (block.type === 'divider') {
      children.push(new Paragraph({
        border: { bottom: { color: 'D0D7DE', style: BorderStyle.SINGLE, size: 6, space: 1 } },
        spacing: { after: 160, line: LINE_SPACING.compact, lineRule: LineRuleType.AUTO },
        children: [new TextRun({ text: ' ' })],
      }))
    } else if (block.type === 'table') {
      children.push(buildTable(block.header, block.rows, scaleWord))
    }
  }
  return children
}

export async function createDocument(input: DocumentInput, workspace: string, roots: string[], fontScale = 1.1, onTarget?: (target: string) => void): Promise<string> {
  const scale = Number.isFinite(fontScale) ? Math.max(1, Math.min(1.5, fontScale)) : 1.1
  const scaledWordFont = (size: number) => Math.round(size * scale)
  const scaledExcelFont = (size: number) => Math.round(size * scale)
  const scaledLayout = (size: number) => Math.ceil(size * scale)
  const title = String(input.title || '工作报告').slice(0, 200)
  const format = input.format || 'docx'
  if (!['docx', 'pptx', 'xlsx', 'pdf', 'md'].includes(format)) throw new Error('仅支持 docx、pptx、xlsx、pdf 和 Markdown')
  const extension = format === 'md' ? 'md' : format
  const defaultName = `${title.replace(/[\\/:*?"<>|]/g, '-').slice(0, 80)}-${new Date().toISOString().slice(0, 10)}.${extension}`
  const target = resolveAuthorizedPath(input.filename || defaultName, workspace, roots, true)
  if (path.extname(target).toLowerCase() !== `.${extension}`) throw new Error(`文件名必须使用 .${extension} 扩展名`)
  onTarget?.(target)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const sections = normalizeSections(input.sections)
  const rows = normalizeList(input.rows).filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object' && !Array.isArray(row))).slice(0, 10000)
  // 配图：仅 PDF / PPTX 支持内嵌；其它格式给出明确提示而不是静默丢弃。
  const images: ImageAsset[] = input.images?.length ? loadDocumentImages(input.images, workspace, roots) : []
  if (images.length && !['pdf', 'pptx'].includes(format)) throw new Error('插图目前仅支持导出为 PDF 或 PPTX，请改用这两种格式')

  if (format === 'md') {
    const markdown = [`# ${title}`, '', ...sections.flatMap((section) => [
      section.heading ? `## ${section.heading}` : '',
      section.content,
      ...section.bullets.map((item) => `- ${item}`),
      '',
    ]), ...(rows.length ? ['## 数据明细', '', ...rows.map((row) => `- ${Object.entries(row).map(([key, value]) => `${key}: ${String(value)}`).join('；')}`)] : [])]
    fs.writeFileSync(target, markdown.filter((line, index) => line || index > 0).join('\n'), 'utf8')
  } else if (format === 'docx') {
    const sectionHeading = (text: string) => new Paragraph({
      heading: HeadingLevel.HEADING_1,
      keepNext: true,
      spacing: { before: 300, after: 160, line: LINE_SPACING.heading, lineRule: LineRuleType.AUTO },
      children: [new TextRun({ text, font: runFont('heading'), bold: true, size: scaledWordFont(29), color: '000000' })],
    })
    const children: Array<Paragraph | Table> = [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 420, line: LINE_SPACING.compact, lineRule: LineRuleType.AUTO },
        children: [new TextRun({ text: title, font: runFont('title'), bold: true, size: scaledWordFont(40), color: '000000' })],
      }),
      ...(input.subtitle ? [new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 420, line: LINE_SPACING.compact, lineRule: LineRuleType.AUTO },
        children: [new TextRun({ text: String(input.subtitle).slice(0, 200), font: runFont('body'), color: '64748B', size: scaledWordFont(24) })],
      })] : []),
      ...sections.flatMap((section) => [
        ...(section.heading ? [sectionHeading(section.heading)] : []),
        // Markdown 原生渲染：标题/列表/代码/表格/行内样式都转成 Word 真实样式。
        ...(section.content ? markdownChildren(section.content, scaledWordFont) : []),
        ...section.bullets.map((item) => new Paragraph({
          bullet: { level: 0 },
          spacing: { after: 0, line: LINE_SPACING.body, lineRule: LineRuleType.AUTO },
          children: [new TextRun({ text: item, font: runFont('body'), size: scaledWordFont(29), color: '000000' })],
        })),
      ]),
    ]
    const tableKeys = [...new Set(rows.flatMap((row) => Object.keys(row)))]
    if (tableKeys.length) {
      children.push(sectionHeading('数据明细'), buildTable(tableKeys, rows.map((row) => tableKeys.map((key) => row[key])), scaledWordFont))
    }
    fs.writeFileSync(target, await Packer.toBuffer(new Document({
      styles: { default: { document: { run: { font: runFont('body'), size: scaledWordFont(29), color: '000000' }, paragraph: { spacing: { after: 0, line: LINE_SPACING.body, lineRule: LineRuleType.AUTO } } } } },
      sections: [{ properties: { page: { margin: { top: 2100, right: 1470, bottom: 1980, left: 1580 } } }, children }],
    })))
  } else if (format === 'pptx') {
    const pptx = new PptxGenJS()
    pptx.layout = 'LAYOUT_WIDE'
    pptx.author = 'AI Mate'
    pptx.subject = title
    pptx.title = title
    // 字号、配色、章节分隔页、数据表格页与配图页统一由 PPT 引擎按设计令牌生成。
    buildPresentation(pptx, { title, subtitle: input.subtitle, sections, rows, images }, scale)
    await pptx.writeFile({ fileName: target })
  } else if (format === 'pdf') {
    await createPdf({ title, subtitle: input.subtitle, sections, rows, images }, target, scale)
  } else {
    const workbook = new ExcelJS.Workbook()
    workbook.creator = 'AI Mate'
    workbook.created = new Date()
    const displayWidth = (value: unknown) => [...String(value ?? '')].reduce((width, character) => width + (/[\u3000-\u9fff\uF900-\uFAFF]/.test(character) ? 2 : 1), 0)
    const wrappedLines = (value: unknown, width: number) => String(value ?? '').split('\n').reduce((lines, line) => lines + Math.max(1, Math.ceil(displayWidth(line) / width)), 0)
    const border = { top: { style: 'thin' as const, color: { argb: 'FFD9D9D9' } }, bottom: { style: 'thin' as const, color: { argb: 'FFD9D9D9' } }, left: { style: 'thin' as const, color: { argb: 'FFD9D9D9' } }, right: { style: 'thin' as const, color: { argb: 'FFD9D9D9' } } }
    const summary = workbook.addWorksheet('分析摘要', { views: [{ state: 'frozen', ySplit: 1, showGridLines: false }] })
    summary.properties.tabColor = { argb: 'FF4F46E5' }
    summary.properties.defaultRowHeight = scaledLayout(22)
    summary.columns = [{ width: scaledLayout(18) }, { width: scaledLayout(88) }]
    summary.pageSetup = { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.35, right: 0.35, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } }
    const titleRow = summary.addRow([title])
    titleRow.height = scaledLayout(46)
    summary.mergeCells('A1:B1')
    titleRow.getCell(1).font = { name: 'SimSun', bold: true, size: scaledExcelFont(20), color: { argb: 'FFFFFFFF' } }
    titleRow.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F1F1F' } }
    titleRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 }
    summary.addRow([]).height = 10
    for (const section of sections) {
      const heading = summary.addRow([section.heading || '章节'])
      heading.height = scaledLayout(30)
      summary.mergeCells(heading.number, 1, heading.number, 2)
      heading.getCell(1).font = { name: 'SimHei', bold: true, size: scaledExcelFont(12), color: { argb: 'FF1F1F1F' } }
      heading.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE7E6E6' } }
      heading.getCell(1).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 }
      if (section.content) {
        const row = summary.addRow(['正文', section.content])
        row.height = Math.min(scaledLayout(180), Math.max(scaledLayout(34), wrappedLines(section.content, 82) * scaledLayout(19) + scaledLayout(12)))
        row.getCell(1).font = { name: 'SimHei', bold: true, size: scaledExcelFont(11), color: { argb: 'FF4F46E5' } }
        row.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } }
        row.getCell(2).font = { name: 'FangSong', size: scaledExcelFont(11), color: { argb: 'FF000000' } }
      }
      section.bullets.forEach((bullet, index) => {
        const row = summary.addRow([`要点 ${index + 1}`, bullet])
        row.height = Math.min(scaledLayout(120), Math.max(scaledLayout(30), wrappedLines(bullet, 82) * scaledLayout(19) + scaledLayout(10)))
        row.getCell(1).font = { name: 'SimHei', bold: true, size: scaledExcelFont(11), color: { argb: 'FF64748B' } }
        row.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } }
        row.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: index % 2 ? 'FFF8FAFC' : 'FFFFFFFF' } }
        row.getCell(2).font = { name: 'FangSong', size: scaledExcelFont(11), color: { argb: 'FF000000' } }
      })
      summary.addRow([]).height = 9
    }
    summary.eachRow({ includeEmpty: true }, (row) => row.eachCell({ includeEmpty: true }, (cell) => {
      cell.border = border
      if (row.number > 2) cell.alignment = { ...cell.alignment, vertical: cell.alignment?.vertical || 'top', wrapText: true }
    }))
    if (rows.length) {
      const sheet = workbook.addWorksheet('数据明细', { views: [{ state: 'frozen', ySplit: 1, showGridLines: false }] })
      sheet.properties.tabColor = { argb: 'FF38BDF8' }
      const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))].slice(0, 100)
      sheet.columns = keys.map((key) => {
        const width = rows.slice(0, 200).reduce((maximum, row) => Math.max(maximum, displayWidth(row[key])), displayWidth(key))
        return { header: key, key, width: Math.min(scaledLayout(42), Math.max(scaledLayout(14), scaledLayout(width + 4))) }
      })
      for (const row of rows) sheet.addRow(row)
      const header = sheet.getRow(1)
      header.height = scaledLayout(32)
      header.eachCell({ includeEmpty: true }, (cell) => {
        cell.font = { name: 'SimHei', bold: true, size: scaledExcelFont(11), color: { argb: 'FFFFFFFF' } }
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F1F1F' } }
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
        cell.border = border
      })
      for (let index = 2; index <= sheet.rowCount; index += 1) {
        const row = sheet.getRow(index)
        const source = rows[index - 2]
        const height = keys.length ? Math.max(...keys.map((key) => wrappedLines(source[key], 34))) : 1
        row.height = Math.min(scaledLayout(100), Math.max(scaledLayout(24), height * scaledLayout(18) + scaledLayout(8)))
        row.eachCell({ includeEmpty: true }, (cell) => {
          cell.font = { name: 'FangSong', size: scaledExcelFont(10), color: { argb: 'FF000000' } }
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: index % 2 ? 'FFFFFFFF' : 'FFF2F2F2' } }
          cell.alignment = { vertical: 'middle', horizontal: typeof cell.value === 'number' ? 'right' : 'left', wrapText: true }
          cell.border = border
        })
      }
      sheet.autoFilter = { from: 'A1', to: { row: 1, column: keys.length } }
      sheet.pageSetup = { paperSize: 9, orientation: keys.length > 5 ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.25, right: 0.25, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } }
    }
    await workbook.xlsx.writeFile(target)
  }
  return target
}

export interface DocumentReplacement {
  find: string
  replacement: string
}

export async function editDocument(source: string, target: string, replacements: DocumentReplacement[]): Promise<void> {
  const extension = path.extname(source).toLowerCase()
  if (!['.docx', '.pptx', '.xlsx'].includes(extension)) throw new Error('文本编辑支持 DOCX、PPTX 和 XLSX；PDF 请使用页面工具或重新生成')
  if (path.extname(target).toLowerCase() !== extension) throw new Error(`输出文件必须使用 ${extension} 扩展名`)
  if (path.resolve(source) === path.resolve(target)) throw new Error('输出路径不能与源文件相同，请保留原文件')
  if (!replacements.length || replacements.length > 100) throw new Error('请提供 1 至 100 组文本替换规则')
  for (const rule of replacements) {
    if (!rule.find || rule.find.length > 2000 || rule.replacement.length > 50000) throw new Error('替换内容为空或超过长度限制')
  }
  if ((await fs.promises.stat(source)).size > 50 * 1024 * 1024) throw new Error('文档超过 50MB 编辑上限')
  fs.mkdirSync(path.dirname(target), { recursive: true })
  if (extension === '.docx') {
    const patches = Object.fromEntries(replacements.map((rule) => {
      const key = rule.find.startsWith('{{') && rule.find.endsWith('}}') ? rule.find.slice(2, -2) : rule.find
      return [key, { type: PatchType.PARAGRAPH, children: [new TextRun({ text: rule.replacement })] }]
    }))
    const output = await patchDocument({ outputType: 'nodebuffer', data: await fs.promises.readFile(source), patches, keepOriginalStyles: true, recursive: true })
    await fs.promises.writeFile(target, output)
  } else if (extension === '.pptx') {
    const archive = await JSZip.loadAsync(await fs.promises.readFile(source))
    const names = Object.keys(archive.files).filter((name) => /^ppt\/(?:slides|notesSlides|charts)\/[^/]+\.xml$/.test(name))
    for (const name of names) {
      let xml = await archive.file(name)!.async('string')
      for (const rule of replacements) xml = replaceXmlText(xml, rule.find, rule.replacement).value
      archive.file(name, xml)
    }
    await fs.promises.writeFile(target, await archive.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
  } else {
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(source)
    workbook.eachSheet((sheet) => sheet.eachRow((row) => row.eachCell((cell) => {
      const value = cell.value as unknown
      if (typeof value === 'string') {
        cell.value = replacements.reduce((text, rule) => text.split(rule.find).join(rule.replacement), value)
      } else if (value && typeof value === 'object' && 'richText' in value) {
        const richText = (value as { richText?: Array<{ text: string }> }).richText
        if (Array.isArray(richText)) {
          for (const part of richText) part.text = replacements.reduce((text, rule) => text.split(rule.find).join(rule.replacement), part.text)
        }
      }
    })))
    await workbook.xlsx.writeFile(target)
  }
}
