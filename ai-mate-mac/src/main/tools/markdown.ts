/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

/**
 * Markdown 解析器（导出侧原生渲染用）。
 *
 * 旧实现把正文按行塞进普通段落，模型只要输出 `# 标题`、`**要点**` 或表格，
 * 导出的 Word/PDF 里就会出现成堆的井号和星号。这里提供一个零依赖的块级 + 行内解析器，
 * 让 Word 用真实的标题样式/加粗/项目符号/表格渲染，PDF 用真实的字号与边框渲染。
 */

export interface InlineRun {
  text: string
  bold?: boolean
  italic?: boolean
  code?: boolean
  /** 链接地址；存在时 text 为链接文字。 */
  link?: string
}

export type MarkdownBlock =
  | { type: 'heading'; level: number; runs: InlineRun[]; text: string }
  | { type: 'paragraph'; runs: InlineRun[]; text: string }
  | { type: 'bullet'; ordered: boolean; index: number; runs: InlineRun[]; text: string }
  | { type: 'code'; lines: string[]; text: string }
  | { type: 'quote'; runs: InlineRun[]; text: string }
  | { type: 'divider' }
  | { type: 'table'; header: string[]; rows: string[][] }

const HEADING = /^(#{1,6})\s+(.*)$/
const BULLET = /^[-*+]\s+(.*)$/
const ORDERED = /^(\d{1,3})[.)]\s+(.*)$/
const QUOTE = /^>\s?(.*)$/
const DIVIDER = /^(?:-{3,}|\*{3,}|_{3,})$/

/** 行内标记：**加粗**、*斜体* / _斜体_、`代码`、[文字](链接)。 */
export function parseInlineRuns(source: string): InlineRun[] {
  const runs: InlineRun[] = []
  const pattern = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|_[^_\n]+_|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g
  let cursor = 0
  let match: RegExpExecArray | null
  const push = (text: string, style: Partial<InlineRun> = {}) => {
    if (!text) return
    const previous = runs[runs.length - 1]
    const matches = previous
      && Boolean(previous.bold) === Boolean(style.bold)
      && Boolean(previous.italic) === Boolean(style.italic)
      && Boolean(previous.code) === Boolean(style.code)
      && (previous.link ?? undefined) === (style.link ?? undefined)
    if (matches && previous) previous.text += text
    else runs.push({ text, ...style })
  }
  while ((match = pattern.exec(source))) {
    push(source.slice(cursor, match.index))
    const token = match[0]
    if ((token.startsWith('**') && token.endsWith('**')) || (token.startsWith('__') && token.endsWith('__'))) push(token.slice(2, -2), { bold: true })
    else if (token.startsWith('`')) push(token.slice(1, -1), { code: true })
    else if (token.startsWith('[')) {
      const split = token.indexOf('](')
      push(token.slice(1, split), { link: token.slice(split + 2, -1) })
    } else push(token.slice(1, -1), { italic: true })
    cursor = match.index + token.length
  }
  push(source.slice(cursor))
  return runs.length ? runs : [{ text: source }]
}

/** 去掉行内标记，得到纯文本（PDF 截断、PPT 图表标签等场景使用）。 */
export function inlineText(runs: InlineRun[]): string {
  return runs.map((run) => run.text).join('')
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|').map((cell) => cell.trim())
}

function isTableDivider(line: string): boolean {
  const cells = splitTableRow(line)
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell))
}

/** 解析 Markdown 为块序列；未识别的行按普通段落保留，绝不丢内容。 */
export function parseMarkdown(source: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = []
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n')
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) { index += 1; continue }

    if (/^```/.test(line.trim())) {
      const fence: string[] = []
      index += 1
      while (index < lines.length && !/^```\s*$/.test(lines[index].trim())) fence.push(lines[index++])
      index += 1
      blocks.push({ type: 'code', lines: fence, text: fence.join('\n') })
      continue
    }

    const heading = line.match(HEADING)
    if (heading) {
      const runs = parseInlineRuns(heading[2].trim())
      blocks.push({ type: 'heading', level: heading[1].length, runs, text: inlineText(runs) })
      index += 1
      continue
    }

    if (DIVIDER.test(line.trim())) { blocks.push({ type: 'divider' }); index += 1; continue }

    if (line.trim().startsWith('|') && index + 1 < lines.length && isTableDivider(lines[index + 1])) {
      const header = splitTableRow(line)
      index += 2
      const rows: string[][] = []
      while (index < lines.length && lines[index].trim().startsWith('|')) { rows.push(splitTableRow(lines[index])); index += 1 }
      blocks.push({ type: 'table', header, rows })
      continue
    }

    if (QUOTE.test(line)) {
      const parts: string[] = []
      while (index < lines.length && QUOTE.test(lines[index])) parts.push(lines[index++].replace(QUOTE, '$1'))
      const runs = parseInlineRuns(parts.join(' '))
      blocks.push({ type: 'quote', runs, text: inlineText(runs) })
      continue
    }

    const bullet = line.match(BULLET)
    if (bullet) {
      const runs = parseInlineRuns(bullet[1])
      blocks.push({ type: 'bullet', ordered: false, index: 0, runs, text: inlineText(runs) })
      index += 1
      continue
    }

    const ordered = line.match(ORDERED)
    if (ordered) {
      const runs = parseInlineRuns(ordered[2])
      blocks.push({ type: 'bullet', ordered: true, index: Number(ordered[1]) || 1, runs, text: inlineText(runs) })
      index += 1
      continue
    }

    const runs = parseInlineRuns(line)
    blocks.push({ type: 'paragraph', runs, text: inlineText(runs) })
    index += 1
  }
  return blocks
}

/** 纯文本内容是否含 Markdown 标记（用于决定是否启用原生渲染路径）。 */
export function looksLikeMarkdown(source: string): boolean {
  return /(^|\n)\s*(#{1,6}\s|[-*+]\s|\d{1,3}[.)]\s|>\s|```|\|.+\|)/.test(source) || /\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)/.test(source)
}
