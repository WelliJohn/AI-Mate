/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { describe, expect, it } from 'vitest'
import { searchSessions } from '../src/renderer/session-search'
import type { Session } from '../src/shared/types'

function session(id: string, title: string, contents: string[]): Session {
  return {
    id,
    title,
    mode: 'agent',
    executionMode: 'fast',
    workspace: '/tmp',
    createdAt: 1,
    updatedAt: 1,
    status: 'completed',
    messages: contents.map((content, index) => ({ id: `${id}-${index}`, sessionId: id, role: index % 2 ? 'assistant' : 'user', content, createdAt: index })),
  }
}

const sessions = [
  session('a', '周报整理', ['帮我写一份周报']),
  session('b', '数据分析', ['分析华东区销售数据', '华东区同比增长 18%，其中重点客户贡献明显，需要进一步拆解渠道结构。']),
]

describe('任务搜索', () => {
  it('空查询返回全部任务且不带片段', () => {
    expect(searchSessions(sessions, '  ')).toHaveLength(2)
    expect(searchSessions(sessions, '')[1].snippet).toBeUndefined()
  })

  it('命中标题时直接返回该任务', () => {
    const results = searchSessions(sessions, '周报')
    expect(results).toHaveLength(1)
    expect(results[0].session.id).toBe('a')
    expect(results[0].snippet).toBeUndefined()
  })

  it('命中消息正文时返回上下文片段，大小写不敏感', () => {
    const results = searchSessions(sessions, '华东区')
    expect(results).toHaveLength(1)
    expect(results[0].session.id).toBe('b')
    expect(results[0].snippet).toContain('华东区')
    expect(searchSessions(sessions, '华东区')).toHaveLength(1)
  })

  it('无匹配时返回空数组', () => {
    expect(searchSessions(sessions, '不存在的关键词')).toEqual([])
  })
})
