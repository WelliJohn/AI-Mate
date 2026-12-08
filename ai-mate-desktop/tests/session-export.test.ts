/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { describe, expect, it } from 'vitest'
import type { Session } from '../src/shared/types'
import { sessionExportFileName, sessionToMarkdown } from '../src/main/services/session-export'

const session: Session = {
  id: 's1',
  title: '三季度销售复盘',
  mode: 'agent',
  executionMode: 'thinking',
  workspace: '/Users/demo/工作区',
  createdAt: 1764547200000,
  updatedAt: 1764550800000,
  status: 'completed',
  messages: [
    {
      id: 'm1',
      sessionId: 's1',
      role: 'user',
      content: '帮我分析三季度销售数据',
      createdAt: 1764547200000,
      attachments: [{ id: 'a1', name: '销售明细.xlsx', path: '/tmp/销售明细.xlsx', size: 1024, extension: 'xlsx', createdAt: 1764547200000 }],
    },
    {
      id: 'm2',
      sessionId: 's1',
      role: 'assistant',
      content: '## 结论\n\n华东区增长 18%。',
      reasoning: '内部推理过程不应出现在导出文件里',
      createdAt: 1764550800000,
      status: 'completed',
    },
  ],
}

describe('会话导出为 Markdown', () => {
  it('保留标题、模式、工作区、对话与附件，并剔除思考过程', () => {
    const markdown = sessionToMarkdown(session, 1764554400000)
    expect(markdown).toContain('# 三季度销售复盘')
    expect(markdown).toContain('工作模式：智能办公')
    expect(markdown).toContain('执行模式：均衡')
    expect(markdown).toContain('/Users/demo/工作区')
    expect(markdown).toContain('## 我')
    expect(markdown).toContain('帮我分析三季度销售数据')
    expect(markdown).toContain('销售明细.xlsx')
    expect(markdown).toContain('## AI Mate')
    expect(markdown).toContain('华东区增长 18%。')
    expect(markdown).not.toContain('内部推理过程')
    expect(markdown.endsWith('\n')).toBe(true)
  })

  it('空会话给出明确说明而不是空白文件', () => {
    const markdown = sessionToMarkdown({ ...session, messages: [] })
    expect(markdown).toContain('还没有消息')
  })

  it('导出文件名去除跨平台非法字符并保留日期', () => {
    const fileName = sessionExportFileName({ ...session, title: '汇报: 一季度/总结?' }, 1764554400000)
    expect(fileName).toBe('AI Mate - 汇报- 一季度-总结 - 2025-12-01.md')
    expect(fileName).not.toMatch(/[\\/:*?"<>|]/)
  })

  it('标题为空时回退为对话记录', () => {
    expect(sessionExportFileName({ ...session, title: '   ' })).toContain('对话记录')
  })
})
