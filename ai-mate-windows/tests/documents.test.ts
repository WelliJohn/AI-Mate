import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { PDFDocument } from 'pdf-lib'
import { createDocument, editDocument, type DocumentInput } from '../src/main/tools/documents'
import { extractDocumentText } from '../src/main/tools/extract'
import { extractPdfPages } from '../src/main/tools/pdf'
import { executeLocalTool, LOCAL_TOOLS } from '../src/main/tools/local'

const itWindows = process.platform === 'win32' ? it : it.skip

let root = ''
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-documents-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

const input = {
  title: '季度经营分析',
  sections: [{ heading: '核心结论', content: '收入保持稳健增长。', bullets: ['优化重点区域投入', '持续关注交付风险'] }],
  rows: [{ 区域: '华东', 收入: 128, 增长率: '12%' }, { 区域: '华南', 收入: 96, 增长率: '9%' }],
}

describe('office document generation', () => {
  it.each(['docx', 'pptx', 'xlsx'] as const)('creates a valid %s package', async (format) => {
    const target = await createDocument({ ...input, format, filename: `analysis.${format}` }, root, [root])
    const content = fs.readFileSync(target)
    expect(content.subarray(0, 2).toString()).toBe('PK')
    expect(content.length).toBeGreaterThan(1000)
  })
  it('styles Word headings, body text and data tables', async () => {
    const target = await createDocument({ ...input, format: 'docx', filename: 'styled.docx' }, root, [root])
    const archive = await JSZip.loadAsync(fs.readFileSync(target))
    const documentXml = await archive.file('word/document.xml')!.async('string')
    const stylesXml = await archive.file('word/styles.xml')!.async('string')
    expect(documentXml).toContain('<w:tbl>')
    expect(documentXml).toContain('w:fill="F2F2F2"')
    expect(documentXml).toContain('w:eastAsia="SimHei"')
    expect(stylesXml).toContain('FangSong')
    expect(await extractDocumentText(target)).toContain('华东')
  })
  it('renders nested JSON sections as real Word headings and readable content', async () => {
    const nested = JSON.stringify([{ heading: '一、核心结论', content: '收入同比增长 12%。', bullets: ['保持增长', '控制成本'] }, { heading: '二、下一步', content: '聚焦重点区域。' }])
    const target = await createDocument({ title: '经营报告', sections: [{ content: nested }], format: 'docx', filename: 'nested-content.docx' } as unknown as DocumentInput, root, [root])
    const archive = await JSZip.loadAsync(fs.readFileSync(target))
    const documentXml = await archive.file('word/document.xml')!.async('string')
    const paragraphs = [...documentXml.matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)].map((match) => match[0])
    const firstHeading = paragraphs.find((paragraph) => paragraph.includes('一、核心结论'))
    const secondHeading = paragraphs.find((paragraph) => paragraph.includes('二、下一步'))
    expect(firstHeading).toContain('w:pStyle w:val="Heading1"')
    expect(secondHeading).toContain('w:pStyle w:val="Heading1"')
    const text = await extractDocumentText(target)
    expect(text).toContain('收入同比增长 12%。')
    expect(text).toContain('保持增长')
    expect(text).not.toContain('heading')
    expect(text).not.toContain('bullets')
    expect(text).not.toContain('{')
    expect(text).not.toContain('}')
  })
  it('adds native charts and visual slides to data-driven presentations', async () => {
    const target = await createDocument({ ...input, format: 'pptx', filename: 'visual.pptx' }, root, [root])
    const archive = await JSZip.loadAsync(fs.readFileSync(target))
    const names = Object.keys(archive.files)
    expect(names.some((name) => /^ppt\/charts\/chart\d+\.xml$/.test(name))).toBe(true)
    expect(names.filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).length).toBeGreaterThanOrEqual(3)
  })
  it('writes spreadsheet rows that can be opened again', async () => {
    const target = await createDocument({ ...input, format: 'xlsx', filename: 'data.xlsx' }, root, [root])
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(target)
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(['分析摘要', '数据明细'])
    const summary = workbook.getWorksheet('分析摘要')!
    const details = workbook.getWorksheet('数据明细')!
    expect(details.rowCount).toBe(3)
    expect(summary.getRow(1).height).toBe(51)
    expect(summary.getCell('A1').font.size).toBe(22)
    expect(summary.views[0]?.showGridLines).toBe(false)
    expect(details.getRow(1).height).toBe(36)
    expect(details.getCell('A1').font.size).toBe(12)
    expect(details.getRow(2).height).toBeGreaterThanOrEqual(27)
    expect(details.getCell('A2').font.size).toBe(11)
    expect(details.getCell('A2').fill).toMatchObject({ type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } })
    expect(details.pageSetup.fitToWidth).toBe(1)
  })
  it('applies the configured font scale through the document tool', async () => {
    const target = await executeLocalTool('create_document', { ...input, format: 'xlsx', filename: 'scaled.xlsx' }, { workspace: root, roots: [root], allowShell: false, documentFontScale: 1.25 })
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(target)
    const summary = workbook.getWorksheet('分析摘要')!
    expect(summary.getCell('A1').font.size).toBe(25)
    expect(summary.getRow(1).height).toBe(58)
    expect(workbook.getWorksheet('数据明细')!.getCell('A1').font.size).toBe(14)
  })
  it('creates a Chinese PDF that can be parsed again', async () => {
    const target = await createDocument({ ...input, format: 'pdf', filename: 'analysis.pdf' }, root, [root])
    expect(fs.readFileSync(target).subarray(0, 4).toString()).toBe('%PDF')
    const text = await extractDocumentText(target)
    expect(text).toContain('季度经营分析')
    expect(text).not.toContain('由 AI Mate 生成')
  })
  itWindows('recognizes PDF and image text locally with Windows OCR', async () => {
    const target = await createDocument({ title: 'AI MATE OCR 2026', sections: [{ heading: 'LOCAL VISION TEST', content: 'LOCAL OCR CONTENT 123456' }], format: 'pdf', filename: 'ocr.pdf' }, root, [root])
    const result = await executeLocalTool('ocr_document', { path: target, pages: [1] }, { workspace: root, roots: [root], allowShell: false })
    expect(result).toContain('Windows OCR')
    expect(result).toContain('"local":true')
    expect(result).toContain('AI MATE')
    expect(result).toContain('123456')
    const image = path.join(root, 'ocr.png')
    const drawing = `Add-Type -AssemblyName System.Drawing; $bmp = New-Object Drawing.Bitmap 1000,300; $graphics = [Drawing.Graphics]::FromImage($bmp); $graphics.Clear([Drawing.Color]::White); $font = New-Object Drawing.Font('Arial',48); $graphics.DrawString('AI MATE OCR 123456',$font,[Drawing.Brushes]::Black,20,80); $bmp.Save('${image.replace(/'/g, "''")}',[Drawing.Imaging.ImageFormat]::Png); $font.Dispose(); $graphics.Dispose(); $bmp.Dispose()`
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', drawing])
    const imageResult = await executeLocalTool('ocr_document', { path: image }, { workspace: root, roots: [root], allowShell: false })
    expect(imageResult).toContain('Windows OCR')
  })
  it('lays out long PDFs across pages without dropping sections or data', async () => {
    const sections = Array.from({ length: 18 }, (_, index) => ({ heading: `第 ${index + 1} 节`, content: `第 ${index + 1} 节的核心结论与必要依据。`.repeat(6), bullets: ['需要保留的关键行动项'] }))
    const rows = Array.from({ length: 12 }, (_, index) => ({ 项目: `项目 ${index + 1}`, 结果: `结果 ${index + 1}`, 说明: '用于验证数据卡片排版的内容' }))
    const target = await createDocument({ title: '多页排版验证', sections, rows, format: 'pdf', filename: 'long.pdf' }, root, [root])
    expect((await PDFDocument.load(fs.readFileSync(target))).getPageCount()).toBeGreaterThan(1)
    const text = await extractDocumentText(target)
    expect(text).toContain('第 18 节')
    expect(text).toContain('项目 12')
  })
  it('extracts text from generated Office documents', async () => {
    for (const format of ['docx', 'pptx', 'xlsx'] as const) {
      const target = await createDocument({ ...input, format, filename: `roundtrip.${format}` }, root, [root])
      const text = await extractDocumentText(target)
      expect(text).toContain('收入保持稳健增长')
      expect(text).not.toContain('AI Mate')
    }
  })
  it('keeps PPT slides paginated, full width and free of off-canvas shapes', async () => {
    const tail = '本页结尾保留全部内容'
    const longContent = `第一部分要点。${'需要拆分排版的长文。'.repeat(180)}${tail}`
    const target = await createDocument({ title: 'PPT 排版检查', sections: [{ heading: '测试章节', content: longContent, bullets: Array.from({ length: 12 }, (_, index) => `要点 ${index + 1}`) }], format: 'pptx', filename: 'layout.pptx' }, root, [root])
    const archive = await JSZip.loadAsync(fs.readFileSync(target))
    const slides = Object.keys(archive.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort()
    expect(slides.length).toBeGreaterThan(3)
    const names = await Promise.all(slides.map((name) => archive.file(name)!.async('text')))
    expect(names.join('')).toContain(tail)
    for (const slideXml of names) {
      const offsets = [...slideXml.matchAll(/<a:off x="(-?\d+)" y="(-?\d+)"\/>/g)].map((match) => ({ x: Number(match[1]), y: Number(match[2]) }))
      const extents = [...slideXml.matchAll(/<a:ext cx="(\d+)" cy="(\d+)"\/>/g)].map((match) => ({ cx: Number(match[1]), cy: Number(match[2]) }))
      expect(offsets.length).toBeGreaterThan(0)
      expect(extents.length).toBeGreaterThan(0)
      offsets.forEach((offset, index) => {
        const extent = extents[index]
        expect(offset.x).toBeGreaterThanOrEqual(0)
        expect(offset.y).toBeGreaterThanOrEqual(0)
        expect(offset.x + extent.cx).toBeLessThanOrEqual(12192000)
        expect(offset.y + extent.cy).toBeLessThanOrEqual(6858000)
      })
    }
  })
  it('uses a graphic panel on every content slide by default', async () => {
    const target = await createDocument({ title: '图文并茂演示', sections: [{ heading: '核心观点', content: '第一部分结论。第二部分结论。', bullets: [] }], format: 'pptx', filename: 'visual-content.pptx' }, root, [root])
    const archive = await JSZip.loadAsync(fs.readFileSync(target))
    const slide = await archive.file('ppt/slides/slide2.xml')!.async('string')
    expect(slide.match(/prst="roundRect"/g)?.length ?? 0).toBeGreaterThanOrEqual(1)
    expect(slide.match(/prst="rect"/g)?.length ?? 0).toBeGreaterThanOrEqual(1)
  })
  it('uses a professional cover and closing design', async () => {
    const target = await createDocument({ title: '专业版式', sections: [{ heading: '章节一', content: '第一部分。', bullets: ['要点一'] }, { heading: '章节二', content: '第二部分。', bullets: ['要点二'] }], format: 'pptx', filename: 'professional.pptx' }, root, [root])
    const archive = await JSZip.loadAsync(fs.readFileSync(target))
    const slideNames = Object.keys(archive.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort()
    const cover = await archive.file(slideNames[0])!.async('string')
    const closing = await archive.file(slideNames.at(-1)!).async('string')
    expect(cover).toContain('val="0F3D64"')
    expect(cover).toContain('val="FFFFFF"')
    expect(closing).toContain('谢谢观看')
  })
  it('creates Markdown and rejects mismatched extensions', async () => {
    const target = await createDocument({ ...input, format: 'md', filename: 'report.md' }, root, [root])
    expect(fs.readFileSync(target, 'utf8')).toContain('# 季度经营分析')
    await expect(createDocument({ ...input, format: 'docx', filename: 'bad.txt' }, root, [root])).rejects.toThrow('扩展名')
  })
  it('edits Word, PowerPoint and Excel files while preserving the sources', async () => {
    const wordSource = await createDocument({ title: '模板', format: 'docx', filename: 'template.docx', sections: [{ content: '你好 {{name}}' }] }, root, [root])
    const wordTarget = path.join(root, 'word-edited.docx')
    await editDocument(wordSource, wordTarget, [{ find: 'name', replacement: '世界' }])
    expect(await extractDocumentText(wordSource)).toContain('{{name}}')
    expect(await extractDocumentText(wordTarget)).toContain('你好 世界')
    const pptSource = await createDocument({ title: '旧标题', format: 'pptx', filename: 'source.pptx', sections: [{ heading: '旧章节', content: '旧内容' }] }, root, [root])
    const pptTarget = path.join(root, 'ppt-edited.pptx')
    await editDocument(pptSource, pptTarget, [{ find: '旧标题', replacement: '新标题' }, { find: '旧内容', replacement: '新内容' }])
    expect(await extractDocumentText(pptSource)).toContain('旧内容')
    expect(await extractDocumentText(pptTarget)).toContain('新标题')
    expect(await extractDocumentText(pptTarget)).toContain('新内容')
    const excelSource = await createDocument({ title: '表格', format: 'xlsx', filename: 'source.xlsx', sections: [{ heading: '摘要', content: '旧文本' }] }, root, [root])
    const excelTarget = path.join(root, 'excel-edited.xlsx')
    await editDocument(excelSource, excelTarget, [{ find: '旧文本', replacement: '新文本' }])
    expect(await extractDocumentText(excelSource)).toContain('旧文本')
    expect(await extractDocumentText(excelTarget)).toContain('新文本')
  })
  it('merges PDFs and extracts pages in a new order', async () => {
    const first = await createDocument({ title: '第一份报告', format: 'pdf', filename: 'first.pdf', sections: [{ content: '第一页内容' }] }, root, [root])
    const second = await createDocument({ title: '第二份报告', format: 'pdf', filename: 'second.pdf', sections: [{ content: '第二页内容' }] }, root, [root])
    const firstPages = (await PDFDocument.load(fs.readFileSync(first))).getPageCount()
    const secondPages = (await PDFDocument.load(fs.readFileSync(second))).getPageCount()
    const merged = path.join(root, 'merged.pdf')
    const context = { workspace: root, roots: [root], allowShell: false }
    await executeLocalTool('merge_pdf', { paths: [first, second], output: merged }, context)
    const mergedPages = (await PDFDocument.load(fs.readFileSync(merged))).getPageCount()
    expect(mergedPages).toBe(firstPages + secondPages)
    const extracted = path.join(root, 'extracted.pdf')
    await executeLocalTool('extract_pdf_pages', { path: merged, pages: [mergedPages, 1], output: extracted }, context)
    expect((await PDFDocument.load(fs.readFileSync(extracted))).getPageCount()).toBe(2)
    const text = await extractDocumentText(extracted)
    expect(text.indexOf('第二份报告')).toBeLessThan(text.indexOf('第一份报告'))
    await expect(extractPdfPages(first, [1], first)).rejects.toThrow('保留原文件')
  })
  it('requires document content to serve the user intent without unrelated material', () => {
    const tool = LOCAL_TOOLS.find((item) => item.name === 'create_document')
    const contract = `${tool?.description || ''}${JSON.stringify(tool?.inputSchema || {})}`
    expect(contract).toContain('用户原始问题')
    expect(contract).toContain('内部分析')
    expect(contract).toContain('无关原始数据')
    expect(contract).toContain('不堆砌资料')
  })
  it('normalizes JSON-encoded and singleton document collections', async () => {
    const encoded = await createDocument({ ...input, format: 'md', filename: 'encoded.md', sections: JSON.stringify(input.sections), rows: JSON.stringify(input.rows) } as unknown as DocumentInput, root, [root])
    expect(fs.readFileSync(encoded, 'utf8')).toContain('优化重点区域投入')
    expect(fs.readFileSync(encoded, 'utf8')).toContain('区域: 华东')
    const singleton = await createDocument({ title: '兼容输入', format: 'md', filename: 'singleton.md', sections: { heading: '章节', content: '正文', bullets: '单个要点' }, rows: { 名称: '数据' } } as unknown as DocumentInput, root, [root])
    expect(fs.readFileSync(singleton, 'utf8')).toContain('- 单个要点')
    expect(fs.readFileSync(singleton, 'utf8')).toContain('名称: 数据')
  })
  it.each(['md', 'tsv', 'yaml', 'env'])('extracts text from the supported %s attachment', async (extension) => {
    const target = path.join(root, `note.${extension}`)
    fs.writeFileSync(target, '可解析的文本内容')
    expect(await extractDocumentText(target)).toContain('可解析的文本内容')
  })
  it('extracts rtf content through the local RTF parser', async () => {
    const target = path.join(root, 'rich.rtf')
    fs.writeFileSync(target, '{\\rtf1 RTF plain content}')
    const text = await extractDocumentText(target)
    expect(text).toContain('RTF plain content')
  })
  it('guides users when legacy office formats cannot be parsed', async () => {
    const legacyPpt = path.join(root, 'old.ppt')
    fs.writeFileSync(legacyPpt, Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))
    await expect(extractDocumentText(legacyPpt)).rejects.toThrow('另存为 .pptx')
  })
})
