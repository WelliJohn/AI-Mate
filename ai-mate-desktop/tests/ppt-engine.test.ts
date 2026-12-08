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
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import PptxGenJS from 'pptxgenjs'
import JSZip from 'jszip'
import {
  PPT_THEME,
  buildPresentation,
  extractNumericSeries,
  fixedColumnWidths,
  numericValue,
  pptFontSize,
  visibleColumns,
  type PptInput,
} from '../src/main/tools/pptx-engine'
import { createDocument } from '../src/main/tools/documents'

const SLIDE_WIDTH_EMU = 12192000
const SLIDE_HEIGHT_EMU = 6858000
const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

let root = ''
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'aimate-ppt-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

function deck(patch: Partial<PptInput> = {}): PptInput {
  return {
    title: '季度经营分析',
    subtitle: '结构化汇报',
    sections: [
      { heading: '核心结论', content: '收入保持稳健增长，重点区域持续放量。', bullets: ['优化重点区域投入', '持续关注交付风险'] },
      { heading: '下一步计划', content: '聚焦交付节奏与回款效率。', bullets: ['排定季度里程碑'] },
    ],
    rows: [{ 区域: '华东', 收入: 128 }, { 区域: '华南', 收入: 96 }],
    images: [],
    ...patch,
  }
}

async function writeDeck(input: PptInput, name = 'deck.pptx'): Promise<{ file: string; archive: JSZip; names: string[] }> {
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE'
  buildPresentation(pptx, input)
  const file = path.join(root, name)
  await pptx.writeFile({ fileName: file })
  const archive = await JSZip.loadAsync(fs.readFileSync(file))
  return { file, archive, names: Object.keys(archive.files) }
}

/** 按编号升序返回 slide 文件（pptxgenjs 从 slide1 起编号）。 */
function slideEntries(names: string[]): string[] {
  return names
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/slide(\d+)/)![1]) - Number(b.match(/slide(\d+)/)![1]))
}

describe('presentation design tokens', () => {
  it('clamps the font scale when rendering sizes', () => {
    expect(pptFontSize('body')).toBe(PPT_THEME.fontSize.body)
    expect(pptFontSize('body', 1.5)).toBe(PPT_THEME.fontSize.body * 1.5)
    expect(pptFontSize('body', 9)).toBe(PPT_THEME.fontSize.body * 1.5)
    expect(pptFontSize('body', 0.2)).toBe(PPT_THEME.fontSize.body)
    expect(pptFontSize('body', Number.NaN)).toBe(PPT_THEME.fontSize.body)
  })
  it('keeps one shared colour and font palette across the deck', () => {
    expect(PPT_THEME.colors.navy).toBe('0F3D64')
    expect(PPT_THEME.font.head).toBe(PPT_THEME.font.body)
    expect(Object.keys(PPT_THEME.fontSize).length).toBeGreaterThanOrEqual(15)
    expect(PPT_THEME.fontSize.tableCell).toBeLessThan(PPT_THEME.fontSize.slideTitle)
  })
  it('returns no chart series when rows carry no numeric columns', () => {
    expect(extractNumericSeries([{ 区域: '华东', 说明: '增长稳健' }, { 区域: '华南', 说明: '承压' }])).toBeNull()
    expect(extractNumericSeries([])).toBeNull()
  })
  it('extracts label and value columns from numeric rows', () => {
    const series = extractNumericSeries([{ 区域: '华东', 收入: 128 }, { 区域: '华南', 收入: 96 }])!
    expect(series.labels).toEqual(['华东', '华南'])
    expect(series.valueKeys).toEqual(['收入'])
    expect(series.series[0].values).toEqual([128, 96])
  })
  it('parses numeric strings, percentages and junk consistently', () => {
    expect(numericValue(12)).toBe(12)
    expect(numericValue('12.5')).toBe(12.5)
    expect(numericValue('12%')).toBe(12)
    expect(numericValue('增长')).toBeNull()
    expect(numericValue(Number.NaN)).toBeNull()
  })
  it('caps visible table columns and reports the total', () => {
    const row = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`列${index + 1}`, index]))
    const { keys, total } = visibleColumns([row])
    expect(keys).toHaveLength(PPT_THEME.layout.maxColumns)
    expect(total).toBe(9)
  })
  it('splits table width into fixed equal columns', () => {
    expect(fixedColumnWidths(4, 12)).toEqual([3, 3, 3, 3])
    expect(fixedColumnWidths(0, 12)).toEqual([])
  })
})

describe('presentation assembly', () => {
  it('does not draw charts when the data has no real numbers', async () => {
    const { names } = await writeDeck(deck({ rows: [{ 区域: '华东', 说明: '增长稳健' }] }))
    expect(names.some((name) => /^ppt\/charts\/chart\d+\.xml$/.test(name))).toBe(false)
    expect(extractNumericSeries([{ 区域: '华东', 说明: '增长稳健' }])).toBeNull()
  })
  it('draws a native chart only for real numeric data', async () => {
    const { names } = await writeDeck(deck())
    expect(names.some((name) => /^ppt\/charts\/chart\d+\.xml$/.test(name))).toBe(true)
  })
  it('keeps the professional cover and closing design', async () => {
    const { archive, names } = await writeDeck(deck())
    const order = slideEntries(names)
    expect(order.length).toBeGreaterThan(1)
    const cover = await archive.file(order[0])!.async('string')
    expect(cover).toContain('0F3D64')
    expect(cover).toContain('季度经营分析')
    const closing = await archive.file(order[order.length - 1])!.async('string')
    expect(closing).toContain('谢谢观看')
    expect(closing).toContain('0F3D64')
  })
  it('adds a section divider for every section of a multi-section deck', async () => {
    const { archive, names } = await writeDeck(deck())
    const stats = buildPresentation(new PptxGenJS(), deck())
    expect(stats.dividers).toBe(2)
    const xmls = await Promise.all(slideEntries(names).map((name) => archive.file(name)!.async('string')))
    const first = xmls.find((xml) => xml.includes('第 1 章 / 共 2 章'))
    const second = xmls.find((xml) => xml.includes('第 2 章 / 共 2 章'))
    expect(first).toBeTruthy()
    expect(first).toContain('01')
    expect(first).toContain('核心结论')
    expect(second).toBeTruthy()
    expect(second).toContain('下一步计划')
  })
  it('skips dividers for a single-section deck', () => {
    const stats = buildPresentation(new PptxGenJS(), deck({ sections: [{ heading: '唯一章节', content: '正文', bullets: [] }] }))
    expect(stats.dividers).toBe(0)
    expect(stats.contentSlides).toBeGreaterThanOrEqual(1)
  })
  it('renders a real data table with fixed column widths', async () => {
    const { archive, names } = await writeDeck(deck())
    let tableXml = ''
    for (const name of slideEntries(names)) {
      const xml = await archive.file(name)!.async('string')
      if (xml.includes('<a:tbl>')) { tableXml = xml; break }
    }
    expect(tableXml).toContain('<a:tbl>')
    const columns = [...tableXml.matchAll(/<a:gridCol w="(\d+)"\/>/g)].map((match) => Number(match[1]))
    expect(columns.length).toBeGreaterThanOrEqual(2)
    expect(new Set(columns).size).toBe(1)
  })
  it('flags table rows beyond the page limit', async () => {
    const rows = Array.from({ length: 20 }, (_, index) => ({ 项目: `项目 ${index + 1}`, 结果: index }))
    const { archive, names } = await writeDeck(deck({ rows }))
    const found = await Promise.all(slideEntries(names).map((name) => archive.file(name)!.async('string')))
    const combined = found.join('')
    expect(combined).toContain('截断提示')
    expect(combined).toContain('共 20 行，仅展示前 12 行')
  })
  it('embeds images as real media parts', async () => {
    const file = path.join(root, 'chart-image.png')
    fs.writeFileSync(file, Buffer.from(PNG_1x1, 'base64'))
    const stats = buildPresentation(new PptxGenJS(), deck({ images: [{ caption: '架构示意', buffer: Buffer.from(PNG_1x1, 'base64'), width: 1, height: 1, mime: 'image/png', file }] }))
    expect(stats.imagePages).toBe(1)
    const pptx = new PptxGenJS()
    pptx.layout = 'LAYOUT_WIDE'
    const target = path.join(root, 'with-image.pptx')
    buildPresentation(pptx, deck({ images: [{ caption: '架构示意', buffer: Buffer.from(PNG_1x1, 'base64'), width: 1, height: 1, mime: 'image/png' }] }))
    await pptx.writeFile({ fileName: target })
    const names = Object.keys((await JSZip.loadAsync(fs.readFileSync(target))).files)
    expect(names.some((name) => /^ppt\/media\/image[\w-]*\.png$/.test(name))).toBe(true)
  })
  it('declares the shared theme fonts in the package', async () => {
    const { archive, names } = await writeDeck(deck())
    expect(names).toContain('ppt/theme/theme1.xml')
    const theme = await archive.file('ppt/theme/theme1.xml')!.async('string')
    expect(theme).toContain('Microsoft YaHei')
  })
  it('keeps every shape inside the slide canvas', async () => {
    const { archive, names } = await writeDeck(deck())
    const slides = slideEntries(names)
    expect(slides.length).toBeGreaterThanOrEqual(5)
    for (const name of slides) {
      const xml = await archive.file(name)!.async('string')
      for (const match of xml.matchAll(/<a:off x="(-?\d+)" y="(-?\d+)"\/>/g)) {
        expect(Math.abs(Number(match[1]))).toBeLessThanOrEqual(SLIDE_WIDTH_EMU)
        expect(Math.abs(Number(match[2]))).toBeLessThanOrEqual(SLIDE_HEIGHT_EMU)
      }
      for (const match of xml.matchAll(/<a:ext cx="(\d+)" cy="(\d+)"\/>/g)) {
        expect(Number(match[1])).toBeLessThanOrEqual(SLIDE_WIDTH_EMU)
        expect(Number(match[2])).toBeLessThanOrEqual(SLIDE_HEIGHT_EMU)
      }
    }
  })
})

describe('presentation through the document tool', () => {
  it('produces a valid package with paginated content slides', async () => {
    const target = await createDocument({
      title: '季度经营分析',
      format: 'pptx',
      filename: 'tool-deck.pptx',
      sections: deck().sections,
      rows: deck().rows,
    }, root, [root])
    expect(fs.readFileSync(target).subarray(0, 2).toString()).toBe('PK')
    const archive = await JSZip.loadAsync(fs.readFileSync(target))
    const slides = slideEntries(Object.keys(archive.files))
    expect(slides.length).toBeGreaterThanOrEqual(5)
    const all = await Promise.all(slides.map((name) => archive.file(name)!.async('string')))
    expect(all.join('')).toContain('谢谢观看')
    expect(all.join('')).toContain('数据明细')
  })
})
