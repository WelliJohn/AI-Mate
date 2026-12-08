/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import PptxGenJS from 'pptxgenjs'
import { fitWithin, type ImageAsset } from './images'

export type Pptx = InstanceType<typeof PptxGenJS>
export type PptxSlide = ReturnType<Pptx['addSlide']>

export interface PptSection {
  heading: string
  content: string
  bullets: string[]
}

export interface PptInput {
  title: string
  subtitle?: string
  sections: PptSection[]
  rows: Array<Record<string, unknown>>
  images: ImageAsset[]
}

/**
 * 演示文稿设计令牌：全篇只从这里取字号与颜色，杜绝每页各写一套字号/配色。
 * 尺寸基于 LAYOUT_WIDE（13.33in × 7.5in）。
 */
export const PPT_THEME = {
  colors: {
    navy: '0F3D64',
    primary: '1F4E79',
    dark: '1F2937',
    muted: '64748B',
    surface: 'F4F7FB',
    accent: '7AA7C7',
    border: 'D8E1EA',
    onDark: 'FFFFFF',
    onDarkSoft: 'D8E1EA',
    tableHeader: '1F4E79',
    tableBorder: 'D6DEE8',
    tableAlt: 'F4F7FB',
  },
  fontSize: {
    cover: 34,
    coverSub: 12,
    slideTitle: 24,
    sectionNumber: 66,
    sectionTitle: 34,
    sectionMeta: 12,
    body: 16,
    bullet: 15,
    panelTitle: 12,
    cardLabel: 10,
    cardValue: 22,
    cardText: 11,
    tableHead: 12,
    tableCell: 11,
    caption: 11,
    footnote: 9,
    closing: 28,
  },
  font: { head: 'Microsoft YaHei', body: 'Microsoft YaHei' },
  layout: {
    width: 13.33,
    height: 7.5,
    marginX: 0.65,
    contentTop: 1.55,
    contentWidth: 12.03,
    maxRows: 12,
    maxColumns: 6,
  },
} as const

export type FontSizeKey = keyof typeof PPT_THEME.fontSize

/** 统一字号入口：所有页面按同一比例缩放，不再出现单页写死字号。 */
export function pptFontSize(key: FontSizeKey, scale = 1): number {
  const value = PPT_THEME.fontSize[key]
  const safe = Number.isFinite(scale) ? Math.max(1, Math.min(1.5, scale)) : 1
  return Math.round(value * safe * 10) / 10
}

export interface NumericSeries {
  labelKey: string
  valueKeys: string[]
  labels: string[]
  series: Array<{ name: string; labels: string[]; values: number[] }>
}

export function numericValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && /^-?\d+(?:\.\d+)?%?$/.test(value.trim())) return Number(value.replace('%', ''))
  return null
}

/**
 * 解析可用的数据源：只有真实数值列才会生成图表。
 * 没有数据源时返回 null，调用方渲染内容卡片，而不是再画"看起来像数据"的假柱状图。
 */
export function extractNumericSeries(rows: Array<Record<string, unknown>>, limit = 8): NumericSeries | null {
  const chartRows = rows.slice(0, limit)
  if (!chartRows.length) return null
  const keys = [...new Set(chartRows.flatMap((row) => Object.keys(row)))]
  if (!keys.length) return null
  const labelKey = keys.find((key) => chartRows.some((row) => typeof row[key] === 'string' && numericValue(row[key]) === null)) || keys[0]
  const valueKeys = keys
    .filter((key) => key !== labelKey && chartRows.filter((row) => numericValue(row[key]) !== null).length >= Math.min(2, chartRows.length))
    .slice(0, 3)
  if (!labelKey || !valueKeys.length) return null
  const labels = chartRows.map((row, index) => String(row[labelKey] || `项目 ${index + 1}`).slice(0, 30))
  return {
    labelKey,
    valueKeys,
    labels,
    series: valueKeys.map((key) => ({ name: key, labels, values: chartRows.map((row) => numericValue(row[key]) || 0) })),
  }
}

/** 表格页列选择：固定列数上限，超出部分给出截断提示。 */
export function visibleColumns(rows: Array<Record<string, unknown>>, max = PPT_THEME.layout.maxColumns): { keys: string[]; total: number } {
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  return { keys: keys.slice(0, max), total: keys.length }
}

/** 固定列宽：表格列宽不随内容变化，避免长文本把列挤变形。 */
export function fixedColumnWidths(count: number, total: number, minWidth = 1.1): number[] {
  if (count <= 0) return []
  const width = Math.max(minWidth, Math.round((total / count) * 100) / 100)
  return Array.from({ length: count }, () => width)
}

function units(value: unknown): number {
  return [...String(value ?? '')].reduce((total, character) => total + (/[⺀-鿿豈-﫿]/.test(character) ? 2 : 1), 0)
}

function splitParagraphs(value: string, maxUnits: number): string[] {
  const output: string[] = []
  let current = ''
  for (const source of value.split('\n')) {
    for (const sentence of source.split(/(?<=[。！？；.!?])/)) {
      if (!sentence.trim()) continue
      if (current && units(`${current}${sentence}`) > maxUnits) {
        output.push(current.trim())
        current = sentence
      } else current = `${current}${sentence}`
    }
  }
  if (current) output.push(current.trim())
  return output.length ? output : ['']
}

function chunkBullets(items: string[], maxCount: number): string[][] {
  return [...items].reduce((chunks, item, index) => {
    if (index % maxCount === 0) chunks.push([])
    chunks[chunks.length - 1].push(item)
    return chunks
  }, [] as string[][])
}

export interface PresentationStats {
  slides: number
  dividers: number
  charted: boolean
  tablePages: number
  imagePages: number
  contentSlides: number
}

/** 按设计令牌往页面写文本：字号、颜色、字体全部来自 PPT_THEME。 */
function writeText(slide: PptxSlide, value: string, key: FontSizeKey, box: { x: number; y: number; w: number; h: number }, options: {
  bold?: boolean
  color?: string
  align?: 'left' | 'center' | 'right'
  valign?: 'top' | 'middle' | 'bottom'
  fit?: 'none' | 'shrink' | 'resize'
  colorKey?: keyof typeof PPT_THEME.colors
} = {}): void {
  slide.addText(value, {
    x: box.x, y: box.y, w: box.w, h: box.h,
    fontSize: pptFontSize(key),
    fontFace: PPT_THEME.font.body,
    color: options.color || PPT_THEME.colors[options.colorKey || 'dark'],
    bold: options.bold || false,
    align: options.align || 'left',
    valign: options.valign || 'middle',
    fit: options.fit || 'shrink',
  })
}

function titleBlock(slide: PptxSlide, title: string): void {
  writeText(slide, title, 'slideTitle', { x: PPT_THEME.layout.marginX, y: 0.45, w: PPT_THEME.layout.contentWidth, h: 0.6 }, { bold: true, colorKey: 'primary' })
  slide.addShape('line', { x: PPT_THEME.layout.marginX, y: 1.15, w: PPT_THEME.layout.contentWidth, h: 0, line: { color: PPT_THEME.colors.border, width: 1.5 } })
}

function pageFootnote(slide: PptxSlide, label: string): void {
  writeText(slide, label, 'footnote', { x: 12.35, y: 7.0, w: 0.4, h: 0.25 }, { align: 'right', colorKey: 'muted' })
}

/** 无数据源时不再绘制假柱状图，改为展示真实的关键句卡片。 */
function highlightPanel(slide: PptxSlide, section: PptSection, x: number, y: number, w: number, h: number): void {
  const hasBullets = section.bullets.length > 0
  slide.addShape('roundRect', { x, y, w, h, fill: { color: PPT_THEME.colors.surface }, line: { color: PPT_THEME.colors.border } })
  writeText(slide, hasBullets ? '重点摘要' : '关键句', 'panelTitle', { x: x + 0.25, y: y + 0.18, w: w - 0.5, h: 0.35 }, { bold: true, colorKey: 'primary' })
  if (hasBullets) {
    section.bullets.slice(0, 4).forEach((item, index) => {
      const cardY = y + 0.68 + index * 0.95
      slide.addShape('roundRect', { x: x + 0.25, y: cardY, w: w - 0.5, h: 0.8, fill: { color: 'FFFFFF' }, line: { color: PPT_THEME.colors.border } })
      slide.addShape('ellipse', { x: x + 0.4, y: cardY + 0.22, w: 0.36, h: 0.36, fill: { color: index === 0 ? PPT_THEME.colors.primary : PPT_THEME.colors.accent }, line: { color: index === 0 ? PPT_THEME.colors.primary : PPT_THEME.colors.accent } })
      writeText(slide, String(index + 1), 'footnote', { x: x + 0.4, y: cardY + 0.22, w: 0.36, h: 0.36 }, { bold: true, align: 'center', color: PPT_THEME.colors.onDark })
      writeText(slide, item, 'cardText', { x: x + 0.95, y: cardY, w: w - 1.45, h: 0.8 })
    })
    return
  }
  const key = section.content.split(/[\n。！？]/).map((value) => value.trim()).find((value) => value.length > 4)
  const quote = key || section.heading || '本章节暂无补充要点'
  const quoteHeight = Math.min(h - 1.4, Math.max(1.6, Math.ceil(units(quote) / 16) * 0.42 + 0.6))
  slide.addShape('roundRect', { x: x + 0.25, y: y + 0.68, w: w - 0.5, h: quoteHeight, fill: { color: 'FFFFFF' }, line: { color: PPT_THEME.colors.border } })
  slide.addShape('rect', { x: x + 0.25, y: y + 0.68, w: 0.08, h: quoteHeight, fill: { color: PPT_THEME.colors.accent }, line: { color: PPT_THEME.colors.accent } })
  writeText(slide, `「${quote}」`, 'cardText', { x: x + 0.5, y: y + 0.78, w: w - 0.9, h: quoteHeight - 0.2 }, { valign: 'top' })
  writeText(slide, `正文关键句 · ${units(quote)} 字`, 'footnote', { x: x + 0.25, y: y + h - 0.5, w: w - 0.5, h: 0.3 }, { colorKey: 'muted' })
}

/**
 * 构建整份演示文稿。
 *
 * 相比旧实现的差异：
 * 1. 删除"无数据源假图表"——没有真实数值列就不再画柱状图；
 * 2. 支持配图（工作区图片或 base64），按比例排入独立配图页；
 * 3. 字号与配色统一走 PPT_THEME；
 * 4. 章节分隔页（多章节时）；
 * 5. 数据表格页（固定列宽 + 截断提示）。
 */
export function buildPresentation(pptx: Pptx, input: PptInput, fontScale = 1): PresentationStats {
  const scale = Number.isFinite(fontScale) ? Math.max(1, Math.min(1.5, fontScale)) : 1
  const { title, sections, rows, images } = input
  const stats: PresentationStats = { slides: 0, dividers: 0, charted: false, tablePages: 0, imagePages: 0, contentSlides: 0 }
  const track = (slide: PptxSlide) => { stats.slides += 1; return slide }

  pptx.theme = { headFontFace: PPT_THEME.font.head, bodyFontFace: PPT_THEME.font.body }

  // 1) 封面
  const cover = track(pptx.addSlide())
  cover.background = { color: PPT_THEME.colors.navy }
  cover.addShape('ellipse', { x: 8.7, y: 0.45, w: 3.9, h: 3.9, fill: { color: PPT_THEME.colors.primary, transparency: 18 }, line: { type: 'none' } })
  cover.addShape('ellipse', { x: 10.25, y: 4.45, w: 2.8, h: 2.8, fill: { color: 'B8CFE6', transparency: 62 }, line: { type: 'none' } })
  cover.addShape('rect', { x: 0.9, y: 2.25, w: 0.08, h: 2.35, fill: { color: PPT_THEME.colors.accent }, line: { color: PPT_THEME.colors.accent } })
  writeText(cover, title, 'cover', { x: 1.25, y: 2.2, w: 9.8, h: 1.25 }, { bold: true, color: PPT_THEME.colors.onDark })
  cover.addShape('line', { x: 1.25, y: 3.8, w: 3.6, h: 0, line: { color: PPT_THEME.colors.accent, width: 2.5 } })
  writeText(cover, input.subtitle || '结构化汇报 · 图文呈现', 'coverSub', { x: 1.25, y: 4.05, w: 6, h: 0.4 }, { color: PPT_THEME.colors.onDarkSoft })

  // 2) 数据图表页（仅当存在真实数值数据源）
  const numeric = extractNumericSeries(rows)
  if (numeric) {
    const slide = track(pptx.addSlide())
    slide.background = { color: 'FFFFFF' }
    titleBlock(slide, '数据图表')
    slide.addChart(pptx.ChartType.bar, numeric.series, {
      x: 0.65, y: 1.45, w: 7.6, h: 5.1, barDir: 'col',
      chartColors: [PPT_THEME.colors.primary, '2F5597', PPT_THEME.colors.accent],
      showLegend: numeric.series.length > 1, showValue: true,
      catAxisLabelFontSize: 10, valAxisLabelFontSize: 9,
      catAxisLabelColor: PPT_THEME.colors.muted, valAxisLabelColor: PPT_THEME.colors.muted,
    })
    const primaryValues = numeric.series[0].values
    const metrics = [
      { label: numeric.valueKeys[0], value: String(primaryValues.reduce((sum, value) => sum + value, 0)) },
      { label: '单项最高', value: String(Math.max(...primaryValues)) },
      { label: '数据项目', value: String(numeric.labels.length) },
    ]
    metrics.forEach((metric, index) => {
      const y = 1.65 + index * 1.55
      slide.addShape('roundRect', { x: 8.7, y, w: 3.85, h: 1.25, fill: { color: index === 0 ? PPT_THEME.colors.surface : 'FFFFFF' }, line: { color: PPT_THEME.colors.border } })
      writeText(slide, metric.label, 'cardLabel', { x: 8.95, y: y + 0.18, w: 3.35, h: 0.25 }, { colorKey: 'muted' })
      writeText(slide, metric.value, 'cardValue', { x: 8.95, y: y + 0.5, w: 3.35, h: 0.48 }, { bold: true, colorKey: 'primary' })
    })
    stats.charted = true
  }

  // 3) 内容概览
  if (sections.length >= 2) {
    const overview = track(pptx.addSlide())
    overview.background = { color: 'FFFFFF' }
    titleBlock(overview, '内容概览')
    sections.slice(0, 6).forEach((section, index) => {
      const col = index % 2
      const row = Math.floor(index / 2)
      const x = 0.75 + col * 6.1
      const y = 1.5 + row * 1.55
      overview.addShape('roundRect', { x, y, w: 5.4, h: 1.2, fill: { color: PPT_THEME.colors.surface }, line: { color: PPT_THEME.colors.border } })
      overview.addShape('roundRect', { x: x + 0.2, y: y + 0.2, w: 0.78, h: 0.8, fill: { color: PPT_THEME.colors.primary }, line: { color: PPT_THEME.colors.primary } })
      writeText(overview, String(index + 1).padStart(2, '0'), 'panelTitle', { x: x + 0.2, y: y + 0.2, w: 0.78, h: 0.8 }, { bold: true, align: 'center', color: PPT_THEME.colors.onDark })
      writeText(overview, section.heading || `核心内容 ${index + 1}`, 'caption', { x: x + 1.15, y: y + 0.22, w: 4.0, h: 0.76 }, { bold: true })
    })
  }

  // 4) 章节分隔页 + 内容页
  const showDividers = sections.length >= 2
  let slideNumber = 1
  sections.forEach((section, sectionIndex) => {
    if (showDividers) {
      const divider = track(pptx.addSlide())
      divider.background = { color: PPT_THEME.colors.navy }
      divider.addShape('ellipse', { x: 9.4, y: 4.4, w: 3.0, h: 3.0, fill: { color: PPT_THEME.colors.primary, transparency: 28 }, line: { type: 'none' } })
      writeText(divider, String(sectionIndex + 1).padStart(2, '0'), 'sectionNumber', { x: 0.9, y: 1.5, w: 4.0, h: 1.5 }, { bold: true, color: PPT_THEME.colors.accent, valign: 'top' })
      divider.addShape('line', { x: 0.95, y: 3.15, w: 3.2, h: 0, line: { color: PPT_THEME.colors.accent, width: 2.5 } })
      writeText(divider, section.heading || `章节 ${sectionIndex + 1}`, 'sectionTitle', { x: 0.9, y: 3.4, w: 11.4, h: 1.1 }, { bold: true, color: PPT_THEME.colors.onDark })
      writeText(divider, `第 ${sectionIndex + 1} 章 / 共 ${sections.length} 章`, 'sectionMeta', { x: 0.95, y: 4.7, w: 6, h: 0.4 }, { color: PPT_THEME.colors.onDarkSoft })
      stats.dividers += 1
    }
    const contentChunks = splitParagraphs(section.content || '', 430)
    const bulletChunks = chunkBullets(section.bullets, 4)
    const partCount = Math.max(contentChunks.length, bulletChunks.length, 1)
    for (let part = 0; part < partCount; part += 1) {
      const contentText = part < contentChunks.length ? contentChunks[part] : ''
      const bullets = part < bulletChunks.length ? bulletChunks[part] : []
      const slide = track(pptx.addSlide())
      slide.background = { color: 'FFFFFF' }
      const heading = `${section.heading || title}${partCount > 1 ? `（${part + 1}/${partCount}）` : ''}`
      titleBlock(slide, heading)
      const panel = { x: 8.15, y: 1.55, w: 4.3, h: 4.85 }
      highlightPanel(slide, section, panel.x, panel.y, panel.w, panel.h)
      if (contentText) writeText(slide, contentText, 'body', { x: 0.8, y: 1.55, w: 6.8, h: bullets.length ? 2.2 : 4.8 }, { valign: 'top' })
      if (bullets.length) {
        slide.addText(bullets.map((item) => ({ text: item, options: { bullet: { indent: 14 }, breakLine: true } })), {
          x: 0.95, y: contentText ? 3.95 : 1.55, w: 6.6, h: contentText ? 2.5 : 4.8,
          fontSize: pptFontSize('bullet', scale), fontFace: PPT_THEME.font.body, color: PPT_THEME.colors.dark,
          paraSpaceAfter: 10, valign: 'top', fit: 'shrink',
        })
      }
      pageFootnote(slide, String(slideNumber).padStart(2, '0'))
      slideNumber += 1
      stats.contentSlides += 1
    }
  })

  // 5) 数据表格页（真表格 + 固定列宽 + 截断提示）
  if (rows.length) {
    const { keys, total } = visibleColumns(rows)
    const slide = track(pptx.addSlide())
    slide.background = { color: 'FFFFFF' }
    titleBlock(slide, '数据明细')
    const columnWidths = fixedColumnWidths(keys.length, PPT_THEME.layout.contentWidth)
    const visibleRows = rows.slice(0, PPT_THEME.layout.maxRows)
    const header: PptxGenJS.TableCell[] = keys.map((key) => ({ text: String(key), options: { bold: true, color: PPT_THEME.colors.onDark, fill: { color: PPT_THEME.colors.tableHeader }, align: 'center' as const } }))
    const body: PptxGenJS.TableCell[][] = visibleRows.map((row, index) => keys.map((key) => ({
      text: row[key] === undefined || row[key] === null ? '' : String(row[key]),
      options: { fill: { color: index % 2 ? PPT_THEME.colors.tableAlt : 'FFFFFF' }, color: PPT_THEME.colors.dark },
    })))
    slide.addTable([header, ...body], {
      x: PPT_THEME.layout.marginX, y: PPT_THEME.layout.contentTop, w: PPT_THEME.layout.contentWidth, colW: columnWidths,
      border: { type: 'solid', pt: 0.5, color: PPT_THEME.colors.tableBorder },
      fontSize: pptFontSize('tableCell', scale), fontFace: PPT_THEME.font.body, valign: 'middle',
      margin: 0.08, autoPage: false,
    })
    const notes: string[] = []
    if (total > keys.length) notes.push(`共 ${total} 列，仅展示前 ${keys.length} 列`)
    if (rows.length > visibleRows.length) notes.push(`共 ${rows.length} 行，仅展示前 ${visibleRows.length} 行`)
    if (notes.length) writeText(slide, `（截断提示：${notes.join('；')}）`, 'footnote', { x: PPT_THEME.layout.marginX, y: 6.75, w: PPT_THEME.layout.contentWidth, h: 0.3 }, { colorKey: 'muted' })
    stats.tablePages += 1
  }

  // 6) 配图页
  for (const image of images) {
    const slide = track(pptx.addSlide())
    slide.background = { color: 'FFFFFF' }
    titleBlock(slide, image.caption ? `配图 · ${image.caption}`.slice(0, 60) : '配图')
    const box = fitWithin(image.width, image.height, PPT_THEME.layout.contentWidth - 1.2, 4.9)
    const x = (PPT_THEME.layout.width - box.width) / 2
    const y = 1.7 + (4.9 - box.height) / 2
    if (image.file) slide.addImage({ path: image.file, x, y, w: box.width, h: box.height })
    else slide.addImage({ data: `data:${image.mime};base64,${image.buffer.toString('base64')}`, x, y, w: box.width, h: box.height })
    if (image.caption) writeText(slide, image.caption, 'caption', { x: PPT_THEME.layout.marginX, y: 6.7, w: PPT_THEME.layout.contentWidth, h: 0.4 }, { align: 'center', colorKey: 'muted' })
    stats.imagePages += 1
  }

  // 7) 结束页
  const closing = track(pptx.addSlide())
  closing.background = { color: PPT_THEME.colors.navy }
  closing.addShape('ellipse', { x: 9.9, y: 4.35, w: 3.1, h: 3.1, fill: { color: PPT_THEME.colors.primary, transparency: 22 }, line: { type: 'none' } })
  writeText(closing, '谢谢观看', 'closing', { x: 0, y: 3.15, w: PPT_THEME.layout.width, h: 0.8 }, { bold: true, align: 'center', color: PPT_THEME.colors.onDark })
  writeText(closing, title, 'caption', { x: 0, y: 4.05, w: PPT_THEME.layout.width, h: 0.35 }, { align: 'center', color: PPT_THEME.colors.onDarkSoft })

  return stats
}
