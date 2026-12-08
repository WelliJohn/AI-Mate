/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { describe, expect, it, vi } from 'vitest'
import { buildSummaryMessages, parseMinutesResponse, summarizeMeeting, transcriptForPrompt } from '../src/main/meeting/summarizer'

describe('会议纪要提示词与解析', () => {
  it('转写稿带时间戳与发言人前缀', () => {
    const text = transcriptForPrompt([
      { speakerLabel: '发言人1', startMs: 0, content: '先同步进度' },
      { speakerLabel: '发言人2', startMs: 75000, content: '我负责联调' },
    ])
    expect(text).toContain('[00:00] 发言人1：先同步进度')
    expect(text).toContain('[01:15] 发言人2：我负责联调')
  })

  it('提示词要求严格 JSON，并区分简洁/正式风格', () => {
    const messages = buildSummaryMessages({
      title: '评审会',
      transcript: '稿件',
      style: 'formal',
      speakerCount: 3,
      durationSeconds: 1800,
    })
    expect(messages[0].content).toContain('严格的 JSON')
    expect(messages[0].content).toContain('正式版')
    const concise = buildSummaryMessages({ title: '站会', transcript: '稿件', style: 'concise', speakerCount: 1, durationSeconds: 300 })
    expect(concise[0].content).toContain('简洁版')
    expect(messages[1].content).toContain('评审会')
  })

  it('解析纯 JSON、代码块 JSON 与中文字段别名', () => {
    const direct = parseMinutesResponse(JSON.stringify({
      summary: '摘要',
      viewpoints: ['观点一', '观点二'],
      decisions: '通过方案',
      todos: '- 张三：本周完成',
      openIssues: '无',
    }))
    expect(direct.viewpoints).toContain('- 观点一')
    expect(direct.decisions).toBe('通过方案')

    const fenced = parseMinutesResponse('好的，结果如下：\n```json\n{"摘要":"中文键","讨论观点":"讨论","会议决议":"决议","待办清单":"待办","遗留问题":"问题"}\n```')
    expect(fenced.summary).toBe('中文键')
    expect(fenced.todos).toBe('待办')
  })

  it('空响应或非 JSON 抛出可读错误', () => {
    expect(() => parseMinutesResponse('')).toThrow(/未返回/)
    expect(() => parseMinutesResponse('我无法整理这份纪要')).toThrow(/JSON/)
  })

  it('summarizeMeeting 以 JSON 模式调用模型并解析结果', async () => {
    const complete = vi.fn(async () => ({
      content: JSON.stringify({ summary: 's', viewpoints: 'v', decisions: 'd', todos: 't', openIssues: 'o' }),
      toolCalls: [],
    }))
    const client = { complete } as never
    const patch = await summarizeMeeting(client, { title: 't', transcript: 'x', style: 'concise', speakerCount: 1, durationSeconds: 60 })
    expect(patch.summary).toBe('s')
    expect(complete.mock.calls[0][3]).toBe(true)
  })
})
