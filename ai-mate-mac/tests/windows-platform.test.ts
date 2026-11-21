/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import JSZip from 'jszip'
import { buildWindowsOcrScript } from '../src/main/platform/windows-ocr-ps'

describe('Windows OCR PowerShell 脚本生成', () => {
  it('注入目标路径与页码，并输出与 mac 对齐的 JSON 形状', () => {
    const script = buildWindowsOcrScript('C:\\Users\\测试\\doc.pdf', [1, 3])
    expect(script).toContain("'C:\\Users\\测试\\doc.pdf'")
    expect(script).toContain('@(1,3)')
    // 关键 WinRT 调用与输出契约。
    expect(script).toContain('Windows.Media.Ocr.OcrEngine')
    expect(script).toContain('Windows.Data.Pdf.PdfDocument')
    expect(script).toContain('ConvertTo-Json')
    expect(script).toContain('pages')
  })

  it('单引号路径被正确转义，避免破坏 PowerShell 字符串', () => {
    const script = buildWindowsOcrScript("C:\\odd'name.png", [])
    expect(script).toContain("'C:\\odd''name.png'")
    expect(script).toContain('@()')
  })

  it('图片分支输出 text 字段', () => {
    const script = buildWindowsOcrScript('C:\\img.PNG', [])
    expect(script).toContain('Load-Bitmap')
    expect(script).toContain('@{ text = $text }')
  })
})

describe('Windows 遗留文档转换（纯 JS，跨平台可测）', () => {
  it('对不支持的二进制 .doc 抛出另存 docx 的指引', async () => {
    const { convertLegacyDocumentWindows } = await import('../src/main/platform/windows-documents')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'win-doc-'))
    const file = path.join(dir, 'legacy.doc')
    fs.writeFileSync(file, Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))
    await expect(convertLegacyDocumentWindows(file)).rejects.toThrow(/docx/)
  })

  it('解析 RTF 控制字并还原段落文本', async () => {
    const { convertLegacyDocumentWindows } = await import('../src/main/platform/windows-documents')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'win-rtf-'))
    const file = path.join(dir, 'note.rtf')
    const rtf = '{\\rtf1\\ansi{\\fonttbl;}}\\f0 Hello {\\b Bold}\\par Second line\\par'
    fs.writeFileSync(file, rtf, 'latin1')
    const text = await convertLegacyDocumentWindows(file)
    expect(text).toContain('Hello')
    expect(text).toContain('Bold')
    expect(text).toContain('Second line')
  })

  it('从 ODT 的 content.xml 提取 text:p 段落', async () => {
    const { convertLegacyDocumentWindows } = await import('../src/main/platform/windows-documents')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'win-odt-'))
    const file = path.join(dir, 'doc.odt')
    const zip = new JSZip()
    zip.file('content.xml',
      '<?xml version="1.0"?><office:document-content xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">'
      + '<text:p>第一段</text:p><text:p>第二段 &amp; 内容</text:p></office:document-content>')
    fs.writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer' }))
    const text = await convertLegacyDocumentWindows(file)
    expect(text).toContain('第一段')
    expect(text).toContain('第二段 & 内容')
  })
})
