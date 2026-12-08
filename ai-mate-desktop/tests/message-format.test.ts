/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { describe, expect, it } from 'vitest'
import {
  buildOutboundMessage,
  markdownToEmailHtml,
  markdownToPlainText,
  toDingTalkMarkdown,
  toFeishuMarkdown,
} from '../src/main/services/message-format'

const markdown = [
  '# 今日 AI 新闻汇总',
  '',
  '这是 **重点结论**，参考 [AI Mate 官网](https://www.skillhub.cn) 与裸链 https://example.com。',
  '',
  '## 要点',
  '- 第一项：模型发布',
  '1. 有序事项',
  '',
  '## 数据',
  '| 模型 | 输入价 |',
  '| --- | --- |',
  '| qwen | 2 |',
  '',
  '> 备注：自动整理。',
].join('\n')

describe('DingTalk markdown', () => {
  it('keeps a clickable standard markdown link and supported syntax', () => {
    const text = toDingTalkMarkdown('日报', markdown)
    expect(text).toContain('### 日报')
    // 标准 md 链接原样保留，钉钉点击可打开
    expect(text).toContain('[AI Mate 官网](https://www.skillhub.cn)')
    expect(text).toContain('**重点结论**')
    expect(text).toContain('- 第一项：模型发布')
    // 正文 ATX 标题降级为加粗，不出现裸 #
    expect(text).not.toContain('# 今日 AI 新闻汇总')
    expect(text).toContain('**今日 AI 新闻汇总**')
  })

  it('downgrades unsupported tables to field text without pipes', () => {
    const text = toDingTalkMarkdown('日报', markdown)
    expect(text).not.toContain('|')
    expect(text).not.toContain('---')
    expect(text).toContain('模型：qwen')
  })
})

describe('Feishu lark_md', () => {
  it('converts links to clickable <a href> and headings to bold', () => {
    const text = toFeishuMarkdown('日报', markdown)
    expect(text.startsWith('**日报**')).toBe(true)
    // 飞书 lark_md 可点击链接形态
    expect(text).toContain('<a href="https://www.skillhub.cn">AI Mate 官网</a>')
    expect(text).not.toContain('# ')
    expect(text).toContain('**今日 AI 新闻汇总**')
  })

  it('downgrades tables without pipe characters', () => {
    const text = toFeishuMarkdown('日报', markdown)
    expect(text).not.toContain('|')
    expect(text).toContain('模型：qwen')
  })
})

describe('email HTML', () => {
  it('renders real anchor tags, headings, lists and HTML tables', () => {
    const html = markdownToEmailHtml(markdown)
    expect(html).toContain('href="https://www.skillhub.cn"')
    expect(html).toContain('<h1')
    expect(html).toContain('<ul')
    expect(html).toContain('<table')
    expect(html).toContain('<th')
    expect(html).toContain('qwen')
  })

  it('escapes raw html to keep layout safe', () => {
    const html = markdownToEmailHtml('恶意 <script>alert(1)</script>')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
  })
})

describe('plain text fallback', () => {
  it('strips markers but keeps the full url so it can still be opened', () => {
    const text = markdownToPlainText(markdown)
    expect(text).not.toContain('#')
    expect(text).not.toContain('**')
    expect(text).not.toContain('|')
    // 链接保留为「文字（网址）」，完整网址可见可复制
    expect(text).toContain('AI Mate 官网（https://www.skillhub.cn）')
    expect(text).toContain('https://example.com')
    expect(text).toContain('模型：qwen')
  })

  it('builds a complete outbound message for all channels', () => {
    const message = buildOutboundMessage('日报', markdown)
    expect(message.dingTalkMarkdown).toContain('](https://')
    expect(message.feishuMarkdown).toContain('<a href=')
    expect(message.html).toContain('href=')
    expect(message.plain).toContain('https://')
  })
})
