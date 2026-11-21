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
import { createDocument } from '../src/main/tools/documents'
import { executeLocalTool } from '../src/main/tools/local'
import { DELIVERY_POLICY } from '../src/shared/data'

let root = ''
let context: { workspace: string; roots: string[]; allowShell: boolean }

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-pdfbatch-'))
  context = { workspace: root, roots: [root], allowShell: false }
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

async function makeMultiPagePdf(): Promise<string> {
  const sections = Array.from({ length: 30 }, (_, index) => ({ heading: `章节 ${index + 1}`, content: `第 ${index + 1} 章的正文内容，包含需要被解析的中文文本。`.repeat(6) }))
  return createDocument({ title: '分页解析验证', sections, format: 'pdf', filename: 'paged.pdf' }, root, [root])
}

describe('parse_pdf tool', () => {
  it('parses a multi-page PDF with page markers and total page count', async () => {
    const target = await makeMultiPagePdf()
    const pageCount = (await PDFDocument.load(fs.readFileSync(target))).getPageCount()
    expect(pageCount).toBeGreaterThan(1)
    const result = await executeLocalTool('parse_pdf', { path: target }, context)
    expect(result).toContain(`PDF 共 ${pageCount} 页`)
    expect(result).toContain('--- 第 1 页 / 共')
    expect(result).toContain('分页解析验证')
  })
  it('parses only the requested pages', async () => {
    const target = await makeMultiPagePdf()
    const result = await executeLocalTool('parse_pdf', { path: target, pages: [1] }, context)
    expect(result).toContain('已解析 1 页')
    expect(result).toContain('--- 第 1 页 / 共')
    expect(result).toContain('以上仅为部分内容')
  })
  it('parses the first N pages and reports remaining pages', async () => {
    const target = await makeMultiPagePdf()
    const result = await executeLocalTool('parse_pdf', { path: target, first: 2 }, context)
    expect(result).toContain('已解析 2 页')
    expect(result).toContain('如需其余页面')
  })
  it('rejects non-PDF files', async () => {
    const textFile = path.join(root, 'note.txt')
    fs.writeFileSync(textFile, 'hello')
    await expect(executeLocalTool('parse_pdf', { path: textFile }, context)).rejects.toThrow('仅支持 PDF')
  })
  it('guides OCR for a PDF without extractable text', async () => {
    const blank = path.join(root, 'blank.pdf')
    const doc = await PDFDocument.create()
    doc.addPage([400, 400])
    fs.writeFileSync(blank, await doc.save())
    const result = await executeLocalTool('parse_pdf', { path: blank }, context)
    expect(result).toContain('ocr_document')
  })
})

describe('batch file tools', () => {
  it('reads multiple files with path markers and isolates failures', async () => {
    fs.writeFileSync(path.join(root, 'a.txt'), '内容 A')
    fs.writeFileSync(path.join(root, 'b.txt'), '内容 B')
    const result = await executeLocalTool('batch_read_files', { paths: ['a.txt', 'b.txt', 'missing.txt'] }, context)
    expect(result).toContain('=== a.txt ===')
    expect(result).toContain('内容 A')
    expect(result).toContain('=== b.txt ===')
    expect(result).toContain('内容 B')
    expect(result).toContain('missing.txt')
    expect(result).toContain('处理失败')
  })
  it('extracts multiple documents in one call', async () => {
    fs.writeFileSync(path.join(root, 'one.md'), '# 第一份')
    fs.writeFileSync(path.join(root, 'two.md'), '# 第二份')
    const result = await executeLocalTool('batch_extract_documents', { paths: ['one.md', 'two.md'] }, context)
    expect(result).toContain('第一份')
    expect(result).toContain('第二份')
  })
  it('writes multiple files and tracks their purposes', async () => {
    const tracked: string[] = []
    const ctx = { ...context, onFile: (file: { path: string; purpose: string }) => tracked.push(`${path.basename(file.path)}:${file.purpose}`) }
    const result = await executeLocalTool('batch_write_files', { files: [{ path: 'result.md', content: '最终交付', purpose: 'result' }, { path: 'temp.py', content: 'print(1)', purpose: 'intermediate' }] }, ctx)
    expect(fs.readFileSync(path.join(root, 'result.md'), 'utf8')).toBe('最终交付')
    expect(fs.readFileSync(path.join(root, 'temp.py'), 'utf8')).toBe('print(1)')
    expect(result).toContain('已写入')
    expect(tracked).toContain('result.md:result')
    expect(tracked).toContain('temp.py:intermediate')
  })
  it('isolates write failures without aborting the whole batch', async () => {
    const result = await executeLocalTool('batch_write_files', { files: [{ path: 'ok.txt', content: '正常', purpose: 'result' }, { path: '../escape.txt', content: 'x', purpose: 'result' }] }, context)
    expect(fs.existsSync(path.join(root, 'ok.txt'))).toBe(true)
    expect(result).toContain('写入失败')
  })
})

describe('delivery policy', () => {
  it('defaults to conversational replies and only generates files on explicit request', () => {
    expect(DELIVERY_POLICY).toContain('默认直接在对话中用文字回复')
    expect(DELIVERY_POLICY).toContain('不主动生成')
    expect(DELIVERY_POLICY).toContain('明确要求交付成品')
    expect(DELIVERY_POLICY).toContain('工作流')
  })
})
