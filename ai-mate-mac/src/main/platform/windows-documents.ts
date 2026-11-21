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
import JSZip from 'jszip'

/** 极简 RTF → 纯文本：去控制字、分组、十六进制转义，还原常见特殊字符。满足遗留 .rtf 读取需求。 */
function rtfToText(input: string): string {
  let text = input
  // 解码 \'hh 十六进制转义（按 Latin-1 取字符，后续统一 UTF-8 容错）。
  text = text.replace(/\\'([0-9a-fA-F]{2})/g, (_match, hex) => String.fromCharCode(parseInt(hex, 16)))
  // 仅丢弃字体表、颜色表、样式表、信息块等头部分组（按名称精确匹配），
  // 不能用通用 {\word...} 规则，否则会误删 {\b 加粗文本} 这类内联样式分组。
  const headerGroups = /\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object|themedata|datastore)\b[^}]*\}/gi
  text = text.replace(headerGroups, '')
  // 常见特殊字符命令。
  const special: Record<string, string> = {
    par: '\n', line: '\n', tab: '\t', endash: '–', emdash: '—',
    lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•',
  }
  text = text.replace(/\\([a-z]+)-?\d* ?/gi, (match, word) => (word in special ? special[word] : ''))
  // 去分组括号与反斜杠转义。
  text = text.replace(/[{}]/g, '').replace(/\\([\\{}_])/g, '$1')
  return text.replace(/\n{3,}/g, '\n\n').trim()
}

function decodeXml(value: string): string {
  return value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
}

/** 读取 ODT（OpenDocument Text）：内容在 content.xml 的 <text:p> 段落中。 */
async function extractOdt(target: string): Promise<string> {
  const archive = await JSZip.loadAsync(await fs.promises.readFile(target))
  const entry = archive.file('content.xml')
  if (!entry) throw new Error('ODT 文件缺少 content.xml，无法解析')
  const xml = await entry.async('string')
  const paragraphs = [...xml.matchAll(/<text:p[^>]*>([\s\S]*?)<\/text:p>/g)].map((match) =>
    decodeXml(match[1].replace(/<[^>]+>/g, '')).trim(),
  )
  return paragraphs.filter(Boolean).join('\n')
}

/**
 * Windows 上替代 mac textutil 的纯 JS 遗留文档转换。
 * 覆盖 RTF / ODT；老式二进制 .doc / .docm / dot 等请用户另存为 .docx（docx 走 mammoth，不经过这里）。
 */
export async function convertLegacyDocumentWindows(target: string): Promise<string> {
  const extension = path.extname(target).toLowerCase().slice(1)
  if (extension === 'rtf') {
    const raw = await fs.promises.readFile(target, 'latin1')
    const text = rtfToText(raw)
    if (!text) throw new Error('RTF 文件内容为空或无法解析，可另存为 .docx 后再上传')
    return text
  }
  if (extension === 'odt') return extractOdt(target)
  if (extension === 'doc' || extension === 'docm' || extension === 'dot' || extension === 'dotx' || extension === 'webarchive') {
    throw new Error(`Windows 版暂不支持 .${extension} 旧格式，请用 Word 另存为 .docx 后再上传`)
  }
  throw new Error(`无法解析 .${extension || '未知'} 文件，可另存为 .docx 后再上传`)
}
