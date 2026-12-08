/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

/**
 * 外部消息平台格式适配（零依赖、纯函数，便于单测）。
 *
 * 同一份定时任务结果（Markdown）按各接收端的原生能力分别渲染，核心诉求是
 * 「链接可直接点击」，并尽量保留排版：
 * - 钉钉：官方 markdown 消息，支持 [文字](url) 可点击链接、加粗、列表、引用、标题；不支持表格，表格降级为文本
 * - 飞书：interactive 卡片的 lark_md，可点击链接用 <a href>；不支持 # 标题与表格，分别降级为加粗行与文本
 * - 邮件：完整 HTML（真实 <a>/表格/标题），并附纯文本兜底
 * - 纯文本：去除所有标记，链接保留「文字（网址）」，保证最朴素环境也能复制打开
 */

export interface OutboundMessage {
  title: string
  plain: string
  html: string
  dingTalkMarkdown: string
  feishuMarkdown: string
}

const SEPARATOR = '────────────────'
const MAX_CHARS = 18000

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function splitTableRow(row: string): string[] {
  return row.replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim())
}

/** 连续空行压缩为最多一个空行，并去掉行尾空格。 */
function collapseBlankLines(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function isTableSeparator(line: string): boolean {
  return /^\|?[\s:|-]+\|?\s*$/.test(line.trim())
}

/** 纯文本行内：去掉标记，链接保留可复制的完整网址。 */
function inlinePlain(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1（$2）')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '「$1」')
    .replace(/(^|[\s(（])\*([^*\n]+)\*/g, '$1$2')
    .replace(/(^|[\s(（])_([^_\n]+)_/g, '$1$2')
}

/** 钉钉 markdown 行内：保留标准 md 链接（可点击）、加粗、行内代码。 */
function inlineDingTalk(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    // 标准 markdown 链接原样保留，钉钉可点击
    .replace(/`([^`]+)`/g, '`$1`')
}

/** 飞书 lark_md 行内：链接必须用 <a href> 才可点击，标题不支持 #。 */
function inlineFeishu(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')
}

/** 邮件 HTML 行内。 */
function inlineHtml(text: string): string {
  let html = escapeHtml(text)
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/__([^_]+)__/g, '<strong>$1</strong>')
  html = html.replace(/`([^`]+)`/g, '<code style="background:#f2f3f7;border-radius:4px;padding:1px 5px;font-family:Menlo,Consolas,monospace;font-size:90%">$1</code>')
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" style="color:#5848d5;text-decoration:none">$1</a>')
  html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
  return html
}

/** 表格降级为纯文本「字段：值」行；单列表退化为条目。 */
function tableToText(header: string[], rows: string[][], inline: (s: string) => string): string[] {
  const blocks: string[] = []
  for (const row of rows) {
    if (header.length <= 1) {
      blocks.push(`· ${inline(row[0] || '')}`)
      continue
    }
    blocks.push(header.map((key, index) => `${inline(key)}：${inline(row[index] || '')}`).join('　'))
  }
  return blocks
}

/** Markdown → 排版纯文本（邮件 text 兜底、最朴素环境）。 */
export function markdownToPlainText(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const out: string[] = []
  let i = 0
  const blank = () => { if (out.length && out[out.length - 1] !== '') out.push('') }

  while (i < lines.length) {
    const raw = lines[i]
    const line = raw.trim()
    if (!line) { i += 1; continue }

    if (/^\|.*\|\s*$/.test(line) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const header = splitTableRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i].trim())) { rows.push(splitTableRow(lines[i].trim())); i += 1 }
      blank(); out.push(...tableToText(header, rows, inlinePlain)); blank()
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) { blank(); out.push(inlinePlain(heading[2])); blank(); i += 1; continue }
    const ul = /^(\s*)[-*+]\s+(.*)$/.exec(raw)
    if (ul) { out.push(`${'  '.repeat(Math.floor(ul[1].length / 2))}· ${inlinePlain(ul[2])}`); i += 1; continue }
    const ol = /^(\s*)\d+[.)]\s+(.*)$/.exec(raw)
    if (ol) { out.push(`${ol[1]}${(/^\s*(\d+)/.exec(raw)?.[1]) || '1'}. ${inlinePlain(ol[2])}`); i += 1; continue }
    if (line.startsWith('>')) { out.push(`备注：${inlinePlain(line.replace(/^>\s?/, ''))}`); i += 1; continue }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) { blank(); out.push(SEPARATOR); blank(); i += 1; continue }
    if (line.startsWith('```')) {
      i += 1
      const code: string[] = []
      while (i < lines.length && !lines[i].trim().startsWith('```')) { code.push(lines[i]); i += 1 }
      i += 1; blank(); out.push(...code); blank(); continue
    }
    const paragraph: string[] = [inlinePlain(line)]
    i += 1
    while (i < lines.length) {
      const next = lines[i].trim()
      if (!next || /^(#|[-*+]\s|\d+[.)]\s|>|\|)|```/.test(next) || /^\|.*\|$/.test(next)) break
      paragraph.push(inlinePlain(next)); i += 1
    }
    out.push(paragraph.join(' ')); blank()
  }
  return collapseBlankLines(out.join('\n')).slice(0, MAX_CHARS)
}

/**
 * 钉钉 markdown：保留其支持的标准子集（标题、加粗、列表、引用、[文字](url) 可点击链接、行内代码）。
 * 不支持表格，降级为「字段：值」文本；代码围栏降级为缩进文本。
 */
export function toDingTalkMarkdown(title: string, markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const out: string[] = [`### ${title}`, '']
  let i = 0
  const blank = () => { if (out[out.length - 1] !== '') out.push('') }

  while (i < lines.length) {
    const raw = lines[i]
    const line = raw.trim()
    if (!line) { i += 1; continue }

    if (/^\|.*\|\s*$/.test(line) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const header = splitTableRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i].trim())) { rows.push(splitTableRow(lines[i].trim())); i += 1 }
      blank(); out.push(...tableToText(header, rows, inlineDingTalk)); blank()
      continue
    }
    if (line.startsWith('```')) {
      i += 1
      const code: string[] = []
      while (i < lines.length && !lines[i].trim().startsWith('```')) { code.push(lines[i]); i += 1 }
      i += 1; blank(); out.push(...code.map((c) => `    ${c}`)); blank(); continue
    }
    // 钉钉对正文 ATX 标题支持不稳定，统一降级为加粗行（消息本身已有三级标题）。
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) { blank(); out.push(`**${inlineDingTalk(heading[2])}**`); blank(); i += 1; continue }
    // 其余块级标记（-、1.、>、---）钉钉 markdown 兼容，行内仅做图片兜底，链接原样保留可点击
    out.push(inlineDingTalk(line))
    i += 1
  }
  return collapseBlankLines(out.join('\n')).slice(0, MAX_CHARS)
}

/**
 * 飞书 lark_md：可点击链接必须用 <a href>；不支持 # 标题（降级为加粗行）与表格（降级文本）。
 * 保留加粗、列表、引用、行内代码等支持的子集。
 */
export function toFeishuMarkdown(title: string, markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const out: string[] = [`**${title}**`, '']
  let i = 0
  const blank = () => { if (out[out.length - 1] !== '') out.push('') }

  while (i < lines.length) {
    const raw = lines[i]
    const line = raw.trim()
    if (!line) { i += 1; continue }

    if (/^\|.*\|\s*$/.test(line) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const header = splitTableRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i].trim())) { rows.push(splitTableRow(lines[i].trim())); i += 1 }
      blank(); out.push(...tableToText(header, rows, inlineFeishu)); blank()
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) { blank(); out.push(`**${inlineFeishu(heading[2])}**`); blank(); i += 1; continue }
    if (line.startsWith('```')) {
      i += 1
      const code: string[] = []
      while (i < lines.length && !lines[i].trim().startsWith('```')) { code.push(lines[i]); i += 1 }
      i += 1; blank(); out.push(...code.map((c) => `    ${c}`)); blank(); continue
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) { blank(); out.push(SEPARATOR); blank(); i += 1; continue }
    out.push(inlineFeishu(line))
    i += 1
  }
  return collapseBlankLines(out.join('\n')).slice(0, MAX_CHARS)
}

function renderTableHtml(header: string[], rows: string[][]): string {
  const head = header.map((cell) => `<th style="padding:8px 10px;text-align:left;background:#f0edff;color:#4b4363;border:1px solid #e3def0;font-size:13px">${inlineHtml(cell)}</th>`).join('')
  const body = rows.map((row) => `<tr>${header.map((_, index) => `<td style="padding:8px 10px;border:1px solid #ece9f3;color:#3a3648;font-size:13px;line-height:1.6">${inlineHtml(row[index] || '')}</td>`).join('')}</tr>`).join('')
  return `<table style="border-collapse:collapse;width:100%;margin:10px 0;font-size:13px"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`
}

/** Markdown → 邮件 HTML，完整支持标题/列表/表格/引用/可点击链接。 */
export function markdownToEmailHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const out: string[] = []
  let i = 0
  let listOpen: 'ul' | 'ol' | null = null
  let quote: string[] = []
  const closeList = () => { if (listOpen) { out.push(listOpen === 'ul' ? '</ul>' : '</ol>'); listOpen = null } }
  const flushQuote = () => { if (quote.length) { out.push(`<blockquote style="margin:8px 0;padding:8px 12px;border-left:3px solid #6c5ce7;background:#f6f4ff;color:#4b465c;border-radius:0 6px 6px 0">${quote.join('<br>')}</blockquote>`); quote = [] } }

  while (i < lines.length) {
    const line = lines[i].trim()
    if (/^\|.*\|\s*$/.test(line) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      closeList(); flushQuote()
      const header = splitTableRow(line); i += 2
      const rows: string[][] = []
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i].trim())) { rows.push(splitTableRow(lines[i].trim())); i += 1 }
      out.push(renderTableHtml(header, rows)); continue
    }
    if (!line) { closeList(); flushQuote(); i += 1; continue }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) { closeList(); flushQuote(); const level = heading[1].length; out.push(`<h${level} style="font-size:${Math.max(16, 22 - level * 2)}px;line-height:1.4;color:#2d293f;margin:14px 0 8px">${inlineHtml(heading[2])}</h${level}>`); i += 1; continue }
    const ul = /^[-*+]\s+(.*)$/.exec(line)
    if (ul) { flushQuote(); if (listOpen !== 'ul') { closeList(); out.push('<ul style="margin:6px 0;padding-left:22px">'); listOpen = 'ul' }; out.push(`<li style="margin:3px 0;line-height:1.7;color:#3a3648">${inlineHtml(ul[1])}</li>`); i += 1; continue }
    const ol = /^\d+[.)]\s+(.*)$/.exec(line)
    if (ol) { flushQuote(); if (listOpen !== 'ol') { closeList(); out.push('<ol style="margin:6px 0;padding-left:22px">'); listOpen = 'ol' }; out.push(`<li style="margin:3px 0;line-height:1.7;color:#3a3648">${inlineHtml(ol[1])}</li>`); i += 1; continue }
    if (line.startsWith('>')) { closeList(); quote.push(inlineHtml(line.replace(/^>\s?/, ''))); i += 1; continue }
    if (/^(-{3,}|\*{3,})$/.test(line)) { closeList(); flushQuote(); out.push('<hr style="border:0;border-top:1px solid #e9e9f0;margin:14px 0">'); i += 1; continue }
    closeList(); flushQuote()
    const paragraph: string[] = [inlineHtml(line)]; i += 1
    while (i < lines.length) {
      const next = lines[i].trim()
      if (!next || /^(#|[-*+]\s|\d+[.)]\s|>|\|)|```/.test(next) || /^\|.*\|$/.test(next)) break
      paragraph.push(inlineHtml(next)); i += 1
    }
    out.push(`<p style="margin:8px 0;line-height:1.75;color:#3a3648;font-size:14px">${paragraph.join('<br>')}</p>`)
  }
  closeList(); flushQuote()
  return out.join('\n')
}

export function wrapEmailHtml(title: string, bodyHtml: string): string {
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',Helvetica,Arial,sans-serif;max-width:760px;margin:0 auto;background:#ffffff">
  <div style="padding:18px 24px;background:linear-gradient(120deg,#6c5ce7,#5848d5);border-radius:10px 10px 0 0"><span style="color:#fff;font-size:17px;font-weight:600">${escapeHtml(title)}</span></div>
  <div style="padding:22px 24px;border:1px solid #ece9f3;border-top:0;border-radius:0 0 10px 10px">
    ${bodyHtml}
    <hr style="border:0;border-top:1px solid #eee;margin:22px 0 12px">
    <p style="margin:0;color:#a09aaa;font-size:12px;line-height:1.7">本邮件由 AI Mate 定时任务自动生成并发送，无需回复；正文链接可直接点击打开。</p>
  </div>
</div>`
}

export function buildOutboundMessage(title: string, markdownBody: string): OutboundMessage {
  const body = markdownBody.trim()
  return {
    title,
    plain: markdownToPlainText(body),
    html: wrapEmailHtml(title, markdownToEmailHtml(body)),
    dingTalkMarkdown: toDingTalkMarkdown(title, body),
    feishuMarkdown: toFeishuMarkdown(title, body),
  }
}
