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
import { AlignmentType, Document, HeadingLevel, LineRuleType, Packer, Paragraph, PatchType, ShadingType, Table, TableCell, TableLayoutType, TableRow, TextRun, VerticalAlignTable, WidthType, patchDocument } from 'docx'
import PptxGenJS from 'pptxgenjs'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { resolveAuthorizedPath } from '../services/security'
import { createPdf } from './pdf'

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

export async function createDocument(input: DocumentInput, workspace: string, roots: string[], fontScale = 1.1, onTarget?: (target: string) => void): Promise<string> {
  const scale = Number.isFinite(fontScale) ? Math.max(1, Math.min(1.5, fontScale)) : 1.1
  const scaledFont = (size: number) => Math.round(size * scale * 10) / 10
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
      spacing: { before: 300, after: 160, line: scaledLayout(510), lineRule: LineRuleType.EXACT },
      children: [new TextRun({ text, font: 'SimHei', size: scaledWordFont(29), color: '000000' })],
    })
    const children: Array<Paragraph | Table> = [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 420, line: scaledLayout(600), lineRule: LineRuleType.EXACT },
        children: [new TextRun({ text: title, font: 'SimSun', bold: true, size: scaledWordFont(40), color: '000000' })],
      }),
      ...sections.flatMap((section) => [
        ...(section.heading ? [sectionHeading(section.heading)] : []),
        ...(section.content ? section.content.split('\n').map((line) => new Paragraph({ alignment: AlignmentType.JUSTIFIED, indent: { firstLine: scaledLayout(580) }, spacing: { after: 0, line: scaledLayout(510), lineRule: LineRuleType.EXACT }, children: [new TextRun({ text: line, font: 'FangSong', size: scaledWordFont(29), color: '000000' })] })) : []),
        ...section.bullets.map((item) => new Paragraph({ bullet: { level: 0 }, spacing: { after: 0, line: scaledLayout(510), lineRule: LineRuleType.EXACT }, children: [new TextRun({ text: item, font: 'FangSong', size: scaledWordFont(29), color: '000000' })] })),
      ]),
    ]
    const tableKeys = [...new Set(rows.flatMap((row) => Object.keys(row)))]
    if (tableKeys.length) {
      const cell = (value: unknown, header = false) => new TableCell({
        shading: { type: ShadingType.CLEAR, fill: header ? 'F2F2F2' : 'FFFFFF' },
        margins: { top: 120, bottom: 120, left: 140, right: 140 },
        verticalAlign: VerticalAlignTable.CENTER,
        children: [new Paragraph({ spacing: { after: 0, line: scaledLayout(320) }, children: [new TextRun({ text: readableContent(value), font: header ? 'SimHei' : 'FangSong', bold: header, size: scaledWordFont(21), color: '000000' })] })],
      })
      children.push(sectionHeading('数据明细'), new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        layout: TableLayoutType.AUTOFIT,
        rows: [
          new TableRow({ tableHeader: true, cantSplit: true, children: tableKeys.map((key) => cell(key, true)) }),
          ...rows.map((row) => new TableRow({ cantSplit: true, children: tableKeys.map((key) => cell(row[key])) })),
        ],
      }))
    }
    fs.writeFileSync(target, await Packer.toBuffer(new Document({
      styles: { default: { document: { run: { font: 'FangSong', size: scaledWordFont(29), color: '000000' }, paragraph: { spacing: { after: 0, line: scaledLayout(510), lineRule: LineRuleType.EXACT } } } } },
      sections: [{ properties: { page: { margin: { top: 2100, right: 1470, bottom: 1980, left: 1580 } } }, children }],
    })))
  } else if (format === 'pptx') {
    const pptx = new PptxGenJS()
    pptx.layout = 'LAYOUT_WIDE'
    pptx.author = 'AI Mate'
    pptx.subject = title
    pptx.title = title
    pptx.theme = { headFontFace: 'Microsoft YaHei', bodyFontFace: 'Microsoft YaHei' }
    const navy = '0F3D64'
    const primary = '1F4E79'
    const dark = '1F2937'
    const muted = '64748B'
    const surface = 'F4F7FB'
    const accent = '7AA7C7'
    const coverText = 'FFFFFF'
    const units = (value: unknown) => [...String(value ?? '')].reduce((total, character) => total + (/[\u3000-\u9fff\uF900-\uFAFF]/.test(character) ? 2 : 1), 0)
    const splitParagraphs = (value: string, maxUnits: number): string[] => {
      const output: string[] = []
      let current = ''
      for (const source of value.split('\n')) {
        for (const sentence of source.split(/(?<=[。！？；.!?])/)) {
          if (!sentence.trim()) continue
          if (current && units(`${current}${sentence}`) > maxUnits) {
            output.push(current.trim())
            current = sentence
          } else {
            current = `${current}${sentence}`
          }
        }
      }
      if (current) output.push(current.trim())
      return output.length ? output : ['']
    }
    const chunkBullets = (items: string[], maxCount: number): string[][] => [...items].reduce((chunks, item, index) => {
      if (index % maxCount === 0) chunks.push([])
      chunks[chunks.length - 1].push(item)
      return chunks
    }, [] as string[][])
    const cover = pptx.addSlide()
    cover.background = { color: navy }
    cover.addShape(pptx.ShapeType.ellipse, { x: 8.7, y: 0.45, w: 3.9, h: 3.9, fill: { color: '1F4E79', transparency: 18 }, line: { type: 'none' } })
    cover.addShape(pptx.ShapeType.ellipse, { x: 10.25, y: 4.45, w: 2.8, h: 2.8, fill: { color: 'B8CFE6', transparency: 62 }, line: { type: 'none' } })
    cover.addShape(pptx.ShapeType.rect, { x: 0.9, y: 2.25, w: 0.08, h: 2.35, fill: { color: accent }, line: { color: accent } })
    cover.addText(title, { x: 1.25, y: 2.2, w: 9.8, h: 1.25, fontSize: scaledFont(34), bold: true, color: coverText, align: 'left', valign: 'middle', fit: 'shrink' })
    cover.addShape(pptx.ShapeType.line, { x: 1.25, y: 3.8, w: 3.6, h: 0, line: { color: accent, width: 2.5 } })
    cover.addText('结构化汇报 · 图文呈现', { x: 1.25, y: 4.05, w: 6, h: 0.4, fontSize: scaledFont(12), color: 'D8E1EA' })
    const chartRows = rows.slice(0, 8)
    const keys = [...new Set(chartRows.flatMap((row) => Object.keys(row)))]
    const numericValue = (value: unknown): number | null => {
      if (typeof value === 'number' && Number.isFinite(value)) return value
      if (typeof value === 'string' && /^-?\d+(?:\.\d+)?%?$/.test(value.trim())) return Number(value.replace('%', ''))
      return null
    }
    const labelKey = keys.find((key) => chartRows.some((row) => typeof row[key] === 'string' && numericValue(row[key]) === null)) || keys[0]
    const valueKeys = keys.filter((key) => key !== labelKey && chartRows.filter((row) => numericValue(row[key]) !== null).length >= Math.min(2, chartRows.length)).slice(0, 3)
    if (chartRows.length && labelKey && valueKeys.length) {
      const labels = chartRows.map((row, index) => String(row[labelKey] || `项目 ${index + 1}`).slice(0, 30))
      const series = valueKeys.map((key) => ({ name: key, labels, values: chartRows.map((row) => numericValue(row[key]) || 0) }))
      const slide = pptx.addSlide()
      slide.background = { color: 'FFFFFF' }
      slide.addText('数据图表', { x: 0.65, y: 0.45, w: 8, h: 0.6, fontSize: scaledFont(24), bold: true, color: primary })
      slide.addChart(pptx.ChartType.bar, series, { x: 0.65, y: 1.45, w: 7.6, h: 5.1, barDir: 'col', chartColors: [primary, '2F5597', '7AA7C7'], showLegend: series.length > 1, showValue: true, catAxisLabelFontSize: 10, valAxisLabelFontSize: 9, catAxisLabelColor: '64748B', valAxisLabelColor: '64748B' })
      const primaryValues = series[0].values
      const metrics = [{ label: valueKeys[0], value: String(primaryValues.reduce((sum, value) => sum + value, 0)) }, { label: '单项最高', value: String(Math.max(...primaryValues)) }, { label: '数据项目', value: String(labels.length) }]
      metrics.forEach((metric, index) => {
        const y = 1.65 + index * 1.55
        slide.addShape(pptx.ShapeType.roundRect, { x: 8.7, y, w: 3.85, h: 1.25, fill: { color: index === 0 ? surface : 'FFFFFF' }, line: { color: 'D8E1EA' } })
        slide.addText(metric.label, { x: 8.95, y: y + 0.18, w: 3.35, h: 0.25, fontSize: scaledFont(10), color: muted })
        slide.addText(metric.value, { x: 8.95, y: y + 0.5, w: 3.35, h: 0.48, fontSize: scaledFont(22), bold: true, color: primary, fit: 'shrink' })
      })
    }
    if (sections.length >= 2) {
      const overview = pptx.addSlide()
      overview.background = { color: 'FFFFFF' }
      overview.addText('内容概览', { x: 0.65, y: 0.45, w: 8, h: 0.6, fontSize: scaledFont(24), bold: true, color: primary })
      overview.addShape(pptx.ShapeType.line, { x: 0.65, y: 1.15, w: 12, h: 0, line: { color: 'D8E1EA', width: 1.5 } })
      sections.slice(0, 6).forEach((section, index) => {
        const col = index % 2
        const row = Math.floor(index / 2)
        const x = 0.75 + col * 6.1
        const y = 1.5 + row * 1.55
        overview.addShape(pptx.ShapeType.roundRect, { x, y, w: 5.4, h: 1.2, fill: { color: surface }, line: { color: 'D8E1EA' } })
        overview.addShape(pptx.ShapeType.roundRect, { x: x + 0.2, y: y + 0.2, w: 0.78, h: 0.8, fill: { color: primary }, line: { color: primary } })
        overview.addText(String(index + 1).padStart(2, '0'), { x: x + 0.2, y: y + 0.2, w: 0.78, h: 0.8, fontSize: scaledFont(12), bold: true, color: coverText, align: 'center', valign: 'middle' })
        overview.addText(section.heading || `核心内容 ${index + 1}`, { x: x + 1.15, y: y + 0.22, w: 4.0, h: 0.76, fontSize: scaledFont(13), bold: true, color: dark, valign: 'middle', fit: 'shrink' })
      })
    }
    let slideNumber = 1
    for (const section of sections) {
      const contentChunks = splitParagraphs(section.content || '', 430)
      const bulletChunks = chunkBullets(section.bullets, 4)
      const partCount = Math.max(contentChunks.length, bulletChunks.length)
      for (let part = 0; part < partCount; part += 1) {
        const contentText = part < contentChunks.length ? contentChunks[part] : ''
        const bullets = part < bulletChunks.length ? bulletChunks[part] : []
        const slide = pptx.addSlide()
        slide.background = { color: 'FFFFFF' }
        const heading = `${section.heading || title}${partCount > 1 ? `（${part + 1}/${partCount}）` : ''}`
        slide.addText(heading, { x: 0.65, y: 0.45, w: 12, h: 0.6, fontSize: scaledFont(24), bold: true, color: primary })
        slide.addShape(pptx.ShapeType.line, { x: 0.65, y: 1.15, w: 12, h: 0, line: { color: 'D8E1EA', width: 1.5 } })
        const panelX = 8.15
        const panelY = 1.55
        const panelW = 4.3
        const panelH = 4.85
        slide.addShape(pptx.ShapeType.roundRect, { x: panelX, y: panelY, w: panelW, h: panelH, fill: { color: surface }, line: { color: 'D8E1EA' } })
        slide.addText(bullets.length ? '重点摘要' : '内容结构', { x: panelX + 0.25, y: panelY + 0.18, w: panelW - 0.5, h: 0.35, fontSize: scaledFont(12), bold: true, color: primary })
        if (bullets.length) {
          bullets.slice(0, 4).forEach((item, index) => {
            const y = panelY + 0.68 + index * 0.95
            slide.addShape(pptx.ShapeType.roundRect, { x: panelX + 0.25, y, w: panelW - 0.5, h: 0.8, fill: { color: 'FFFFFF' }, line: { color: 'D8E1EA' } })
            slide.addShape(pptx.ShapeType.ellipse, { x: panelX + 0.4, y: y + 0.22, w: 0.36, h: 0.36, fill: { color: index === 0 ? primary : accent }, line: { color: index === 0 ? primary : accent } })
            slide.addText(String(index + 1), { x: panelX + 0.4, y: y + 0.22, w: 0.36, h: 0.36, fontSize: scaledFont(9), bold: true, color: coverText, align: 'center', valign: 'middle' })
            slide.addText(item, { x: panelX + 0.95, y, w: panelW - 1.45, h: 0.8, fontSize: scaledFont(11), color: dark, valign: 'middle', fit: 'shrink' })
          })
        } else {
          const weights = contentText ? splitParagraphs(contentText, 720).map((paragraph) => Math.max(1, units(paragraph))) : [1.2, 0.8, 1.6].map((value) => value * 10)
          const maximum = Math.max(...weights)
          weights.slice(0, 4).forEach((weight, index) => {
            const height = Math.max(0.45, (weight / maximum) * 1.8)
            slide.addShape(pptx.ShapeType.rect, { x: panelX + 0.8 + index * 0.85, y: panelY + 3.65 - height, w: 0.5, h: height, fill: { color: [primary, '2F5597', accent, 'B8CFE6'][index] }, line: { color: [primary, '2F5597', accent, 'B8CFE6'][index] } })
          })
          slide.addShape(pptx.ShapeType.line, { x: panelX + 0.65, y: panelY + 3.65, w: 3.2, h: 0, line: { color: muted, width: 1 } })
        }
        if (contentText) slide.addText(contentText, { x: 0.8, y: 1.55, w: 6.8, h: bullets.length ? 2.2 : 4.8, fontSize: scaledFont(16), color: dark, valign: 'top', breakLine: false, fit: 'shrink' })
        if (bullets.length) slide.addText(bullets.map((item) => ({ text: item, options: { bullet: { indent: 14 }, breakLine: true } })), { x: 0.95, y: contentText ? 3.95 : 1.55, w: 6.6, h: contentText ? 2.5 : 4.8, fontSize: scaledFont(15), color: dark, paraSpaceAfter: 10, valign: 'top', fit: 'shrink' })
        slide.addText(String(slideNumber).padStart(2, '0'), { x: 12.35, y: 7.0, w: 0.4, h: 0.25, fontSize: scaledFont(9), color: muted, align: 'right' })
        slideNumber += 1
      }
    }
    const closing = pptx.addSlide()
    closing.background = { color: navy }
    closing.addShape(pptx.ShapeType.ellipse, { x: 9.9, y: 4.35, w: 3.1, h: 3.1, fill: { color: '1F4E79', transparency: 22 }, line: { type: 'none' } })
    closing.addText('谢谢观看', { x: 0, y: 3.15, w: 13.33, h: 0.8, fontSize: scaledFont(28), bold: true, color: coverText, align: 'center', valign: 'middle' })
    closing.addText(title, { x: 0, y: 4.05, w: 13.33, h: 0.35, fontSize: scaledFont(11), color: 'D8E1EA', align: 'center' })
    await pptx.writeFile({ fileName: target })
  } else if (format === 'pdf') {
    await createPdf({ title, sections, rows }, target, scale)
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
