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
import { PDFDocument } from 'pdf-lib'
import { PDF_LIMITS, adaptiveLineGap, createPdf, fixedColumnWidths, tokenizeRuns, truncateMeasured } from '../src/main/tools/pdf'
import { detectImageMime, fitWithin, imageDimensions, loadDocumentImages, MAX_DOCUMENT_IMAGES } from '../src/main/tools/images'
import { extractDocumentText } from '../src/main/tools/extract'

const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function pngBuffer(width = 1, height = 1): Buffer {
  const buffer = Buffer.from(PNG_1x1, 'base64')
  if (width !== 1 || height !== 1) {
    buffer.writeUInt32BE(width, 16)
    buffer.writeUInt32BE(height, 20)
  }
  return buffer
}

function jpegBuffer(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(32)
  buffer[0] = 0xff
  buffer[1] = 0xd8
  buffer[2] = 0xff
  buffer[3] = 0xc0
  buffer.writeUInt16BE(0x11, 4)
  buffer[6] = 0x08
  buffer.writeUInt16BE(height, 7)
  buffer.writeUInt16BE(width, 9)
  return buffer
}

let root = ''
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'aimate-pdf-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('pdf layout helpers', () => {
  it('grows the line gap with the font size so glyphs are never clipped', () => {
    expect(adaptiveLineGap(14)).toBe(7)
    expect(adaptiveLineGap(28)).toBe(14)
    expect(adaptiveLineGap(28, 1.5)).toBe(21)
    expect(adaptiveLineGap(1)).toBe(2)
    expect(adaptiveLineGap(0)).toBe(2)
  })
  it('splits the table width into fixed equal columns', () => {
    expect(fixedColumnWidths(3, 442)).toEqual([147.33, 147.33, 147.33])
    expect(fixedColumnWidths(1, 442)).toEqual([442])
    expect(fixedColumnWidths(0, 442)).toEqual([])
  })
  it('truncates overlong text with an ellipsis and leaves fitting text alone', () => {
    expect(truncateMeasured('华东', 100, (value) => value.length)).toBe('华东')
    const text = '这是一个非常长的单元格内容用于验证截断'
    const result = truncateMeasured(text, 8, (value) => value.length)
    expect(result.endsWith('…')).toBe(true)
    expect(result.length).toBeLessThanOrEqual(9)
    expect(text.startsWith(result.slice(0, -1))).toBe(true)
    expect(truncateMeasured('内容', 0, (value) => value.length)).toBe('')
  })
  it('tokenises CJK per character while preserving run styles and whitespace', () => {
    const cjk = tokenizeRuns([{ text: '中文ab', bold: true }])
    expect(cjk.map((token) => token.text)).toEqual(['中', '文', 'ab'])
    expect(cjk.every((token) => token.run.bold)).toBe(true)
    expect(tokenizeRuns([{ text: 'hello world' }]).map((token) => token.text)).toEqual(['hello', ' ', 'world'])
  })
  it('exposes the documented export limits', () => {
    expect(PDF_LIMITS.maxColumns).toBe(6)
    expect(PDF_LIMITS.maxRows).toBe(500)
    expect(PDF_LIMITS.maxCellLines).toBeGreaterThan(0)
    expect(PDF_LIMITS.maxImageWidth).toBeGreaterThan(0)
  })
  it('scales images down to the drawing box without upscaling', () => {
    expect(fitWithin(800, 400, 400, 400)).toEqual({ width: 400, height: 200 })
    expect(fitWithin(100, 50, 400, 400)).toEqual({ width: 100, height: 50 })
    expect(fitWithin(1000, 500, 400, 300)).toEqual({ width: 400, height: 200 })
  })
})

describe('pdf export output', () => {
  it('produces a parseable multi-page PDF with page numbers', async () => {
    const target = path.join(root, 'numbered.pdf')
    const sections = Array.from({ length: 14 }, (_, index) => ({ heading: `第 ${index + 1} 节`, content: `第 ${index + 1} 节需要足够长的正文才会翻页。`.repeat(4) }))
    await createPdf({ title: '页码验证报告', sections, rows: [] }, target)
    expect(fs.readFileSync(target).subarray(0, 4).toString()).toBe('%PDF')
    expect((await PDFDocument.load(fs.readFileSync(target))).getPageCount()).toBeGreaterThan(1)
    const text = await extractDocumentText(target)
    expect(text).toContain('第 1 页 / 共')
    expect(text).toContain('页码验证报告')
  })
  it('renders markdown headings, quotes and code natively', async () => {
    const target = path.join(root, 'markdown.pdf')
    await createPdf({
      title: 'Markdown 渲染',
      sections: [{ heading: '正文', content: '## 二级标题\n> 这是引用结论\n\n```bash\nnpm test\n```\n普通段落 **重点**。', bullets: [] }],
      rows: [],
    }, target)
    const text = await extractDocumentText(target)
    expect(text).toContain('二级标题')
    expect(text).not.toContain('## 二级标题')
    expect(text).toContain('这是引用结论')
    expect(text).not.toContain('> 这是引用结论')
    expect(text).toContain('npm test')
    expect(text).toContain('普通段落')
  })
  it('renders a real table with headers and row values', async () => {
    const target = path.join(root, 'table.pdf')
    await createPdf({
      title: '数据表格',
      sections: [],
      rows: [{ 区域: '华东', 收入: 128 }, { 区域: '华南', 收入: 96 }],
    }, target)
    const text = await extractDocumentText(target)
    expect(text).toContain('数据明细')
    expect(text).toContain('区域')
    expect(text).toContain('华东')
    expect(text).toContain('华南')
    expect(text).toContain('128')
  })
  it('flags overlong cells with a truncation note', async () => {
    const target = path.join(root, 'truncated.pdf')
    const longCell = '这段内容非常长，需要在单元格里换很多行才能放下，因此必须被截断并给出提示。'.repeat(6)
    await createPdf({ title: '截断验证', sections: [], rows: [{ 项目: 'A', 说明: longCell }] }, target)
    const text = await extractDocumentText(target)
    expect(text).toContain('截断提示')
    expect(text).toContain('已截断并以省略号标记')
    expect(text).not.toContain(longCell)
  })
  it('flags columns beyond the visible limit', async () => {
    const target = path.join(root, 'columns.pdf')
    const row = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`列${index + 1}`, index]))
    await createPdf({ title: '列数验证', sections: [], rows: [row] }, target)
    const text = await extractDocumentText(target)
    expect(text).toContain('共 9 列，仅展示前 6 列')
  })
  it('embeds PNG images with their captions', async () => {
    const target = path.join(root, 'image.pdf')
    await createPdf({
      title: '配图验证',
      sections: [{ heading: '架构示意', content: '配图应出现在正文中。', bullets: [] }],
      rows: [],
      images: [{ caption: '图 1 架构示意', buffer: pngBuffer(80, 40), width: 80, height: 40, mime: 'image/png' }],
    }, target)
    expect(fs.readFileSync(target).toString('latin1')).toContain('/Subtype /Image')
    const text = await extractDocumentText(target)
    expect(text).toContain('图 1 架构示意')
    expect(text).toContain('配图')
  })
})

describe('document image loading', () => {
  it('reads pixel dimensions and rejects non-image buffers', () => {
    expect(imageDimensions(pngBuffer(12, 34))).toEqual({ width: 12, height: 34 })
    expect(imageDimensions(jpegBuffer(640, 480))).toEqual({ width: 640, height: 480 })
    expect(imageDimensions(Buffer.from('这不是图片内容，长度也足够长以便测试'))).toBeNull()
    expect(detectImageMime(Buffer.from('plain text content here'))).toBeNull()
    expect(detectImageMime(pngBuffer())).toBe('image/png')
    expect(detectImageMime(jpegBuffer(2, 2))).toBe('image/jpeg')
  })
  it('loads images from inside the workspace', () => {
    const file = path.join(root, 'diagram.png')
    fs.writeFileSync(file, pngBuffer(40, 20))
    const assets = loadDocumentImages([{ path: 'diagram.png', caption: '示意' }], root, [root])
    expect(assets).toHaveLength(1)
    expect(assets[0]).toMatchObject({ caption: '示意', width: 40, height: 20, mime: 'image/png' })
    expect(assets[0].file).toBe(file)
  })
  it('loads images from data urls', () => {
    const assets = loadDocumentImages([{ data: `data:image/png;base64,${PNG_1x1}` }], root, [root])
    expect(assets).toHaveLength(1)
    expect(assets[0].dataUrl).toContain('data:image/png;base64,')
  })
  it('rejects paths that escape the authorised workspace', () => {
    expect(() => loadDocumentImages([{ path: '/etc/hosts' }], root, [root])).toThrow()
  })
  it('rejects unsupported image formats with an actionable message', () => {
    const file = path.join(root, 'photo.gif')
    fs.writeFileSync(file, Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(20)]))
    expect(() => loadDocumentImages([{ path: 'photo.gif' }], root, [root])).toThrow('支持 PNG / JPEG')
  })
  it('rejects malformed image entries', () => {
    expect(() => loadDocumentImages([{ caption: '缺图' }], root, [root])).toThrow('缺少 path 或 data 字段')
    expect(() => loadDocumentImages([{ data: 'data:text/plain;base64,AAAA' }], root, [root])).toThrow()
  })
  it('caps the number of images per document', () => {
    const inputs = Array.from({ length: MAX_DOCUMENT_IMAGES + 4 }, () => ({ data: `data:image/png;base64,${PNG_1x1}` }))
    expect(loadDocumentImages(inputs, root, [root])).toHaveLength(MAX_DOCUMENT_IMAGES)
    expect(MAX_DOCUMENT_IMAGES).toBe(8)
  })
})
