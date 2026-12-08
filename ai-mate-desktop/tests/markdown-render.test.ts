/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { describe, expect, it } from 'vitest'
import { inlineText, looksLikeMarkdown, parseInlineRuns, parseMarkdown } from '../src/main/tools/markdown'

describe('markdown block parsing', () => {
  it('parses a level-1 heading without the hash markers', () => {
    const [block] = parseMarkdown('# 核心结论')
    expect(block).toMatchObject({ type: 'heading', level: 1, text: '核心结论' })
  })
  it('parses a level-3 heading', () => {
    const [block] = parseMarkdown('### 风险与建议')
    expect(block).toMatchObject({ type: 'heading', level: 3, text: '风险与建议' })
  })
  it('treats more than six hashes as an ordinary paragraph', () => {
    const [block] = parseMarkdown('####### 不是标题')
    expect(block.type).toBe('paragraph')
    expect(block.type === 'paragraph' && block.text).toContain('#######')
  })
  it('parses plain paragraphs', () => {
    const [block] = parseMarkdown('收入保持稳健增长。')
    expect(block).toMatchObject({ type: 'paragraph', text: '收入保持稳健增长。' })
  })
  it('keeps every content line instead of dropping unrecognised input', () => {
    const blocks = parseMarkdown('第一行\n\n第二行\n第三行')
    expect(blocks.map((block) => block.type === 'paragraph' && block.text)).toEqual(['第一行', '第二行', '第三行'])
  })
  it('parses unordered bullet items', () => {
    const blocks = parseMarkdown('- 优化重点区域投入\n- 持续关注交付风险')
    expect(blocks).toHaveLength(2)
    expect(blocks.every((block) => block.type === 'bullet')).toBe(true)
    expect(blocks[0].type === 'bullet' && blocks[0].text).toBe('优化重点区域投入')
  })
  it('parses ordered list items with their numbering', () => {
    const [block] = parseMarkdown('1. 先做市场判断')
    expect(block).toMatchObject({ type: 'bullet', ordered: true, index: 1 })
    const [second] = parseMarkdown('12) 再确认交付节奏')
    expect(second).toMatchObject({ type: 'bullet', ordered: true, index: 12 })
  })
  it('parses a fenced code block with its lines', () => {
    const [block] = parseMarkdown('```bash\necho hello\necho world\n```')
    expect(block).toMatchObject({ type: 'code' })
    expect(block.type === 'code' && block.lines).toEqual(['echo hello', 'echo world'])
  })
  it('keeps an unterminated code fence as a code block', () => {
    const [block] = parseMarkdown('```\nconst a = 1')
    expect(block.type).toBe('code')
    expect(block.type === 'code' && block.text).toContain('const a = 1')
  })
  it('merges consecutive quote lines into one block', () => {
    const blocks = parseMarkdown('> 结论先行\n> 依据可核验')
    expect(blocks).toHaveLength(1)
    expect(blocks[0]).toMatchObject({ type: 'quote' })
    expect(blocks[0].type === 'quote' && blocks[0].text).toContain('结论先行')
    expect(blocks[0].type === 'quote' && blocks[0].text).toContain('依据可核验')
  })
  it('parses a horizontal divider', () => {
    const [block] = parseMarkdown('---')
    expect(block).toEqual({ type: 'divider' })
    const [stars] = parseMarkdown('***')
    expect(stars).toEqual({ type: 'divider' })
  })
  it('parses a GFM table into header and rows', () => {
    const table = ['| 区域 | 收入 |', '| --- | --- |', '| 华东 | 128 |', '| 华南 | 96 |'].join('\n')
    const [block] = parseMarkdown(table)
    expect(block).toMatchObject({ type: 'table', header: ['区域', '收入'] })
    expect(block.type === 'table' && block.rows).toEqual([['华东', '128'], ['华南', '96']])
  })
  it('does not treat a lone pipe row as a table', () => {
    const [block] = parseMarkdown('| 只有一行')
    expect(block.type).toBe('paragraph')
  })
  it('normalises CRLF line endings', () => {
    const blocks = parseMarkdown('# 标题\r\n正文内容\r\n')
    expect(blocks[0].type === 'heading' && blocks[0].text).toBe('标题')
    expect(blocks[1].type === 'paragraph' && blocks[1].text).toBe('正文内容')
  })
  it('returns no blocks for empty input', () => {
    expect(parseMarkdown('')).toEqual([])
    expect(parseMarkdown('   \n\n  ')).toEqual([])
  })
})

describe('markdown inline runs', () => {
  it('marks bold runs', () => {
    expect(parseInlineRuns('**重点**内容')).toEqual([{ text: '重点', bold: true }, { text: '内容' }])
  })
  it('marks italic runs', () => {
    expect(parseInlineRuns('*斜体*')).toEqual([{ text: '斜体', italic: true }])
    expect(parseInlineRuns('_斜体_')).toEqual([{ text: '斜体', italic: true }])
  })
  it('marks inline code runs', () => {
    expect(parseInlineRuns('运行 `npm test` 即可')).toEqual([
      { text: '运行 ' },
      { text: 'npm test', code: true },
      { text: ' 即可' },
    ])
  })
  it('keeps the link target on link runs', () => {
    expect(parseInlineRuns('[文档](https://example.com/doc)')).toEqual([
      { text: '文档', link: 'https://example.com/doc' },
    ])
  })
  it('returns a single plain run when there is no markup', () => {
    expect(parseInlineRuns('纯文本内容')).toEqual([{ text: '纯文本内容' }])
  })
  it('merges adjacent runs that share the same style', () => {
    const runs = parseInlineRuns('甲乙丙')
    expect(runs).toHaveLength(1)
    expect(runs[0].text).toBe('甲乙丙')
  })
  it('leaves unmatched markers as literal text', () => {
    const runs = parseInlineRuns('余额是 100 * 3')
    expect(inlineText(runs)).toBe('余额是 100 * 3')
  })
  it('joins runs into plain text', () => {
    const runs = parseInlineRuns('**结论**：增长 12%')
    expect(inlineText(runs)).toBe('结论：增长 12%')
  })
})

describe('markdown detection', () => {
  it('detects headings, bullets and fences as markdown', () => {
    expect(looksLikeMarkdown('# 标题')).toBe(true)
    expect(looksLikeMarkdown('- 要点')).toBe(true)
    expect(looksLikeMarkdown('1. 步骤')).toBe(true)
    expect(looksLikeMarkdown('> 引用')).toBe(true)
    expect(looksLikeMarkdown('```js\ncode\n```')).toBe(true)
    expect(looksLikeMarkdown('| a | b |\n|---|---|')).toBe(true)
    expect(looksLikeMarkdown('**加粗**')).toBe(true)
    expect(looksLikeMarkdown('[链接](https://example.com)')).toBe(true)
  })
  it('reports plain prose as non-markdown', () => {
    expect(looksLikeMarkdown('这是一段普通的中文说明。')).toBe(false)
    expect(looksLikeMarkdown('')).toBe(false)
    expect(looksLikeMarkdown('价格 100 * 3 = 300')).toBe(false)
  })
  it('keeps block parsing lossless for mixed documents', () => {
    const source = '# 报告\n\n正文 **结论**。\n\n- 要点一\n\n| A | B |\n| --- | --- |\n| 1 | 2 |'
    const blocks = parseMarkdown(source)
    expect(blocks.map((block) => block.type)).toEqual(['heading', 'paragraph', 'bullet', 'table'])
    expect(blocks.some((block) => block.type === 'paragraph' && block.type === 'paragraph' && block.text.includes('结论'))).toBe(true)
  })
})
