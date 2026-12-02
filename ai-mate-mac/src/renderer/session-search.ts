/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { Session } from '@shared/types'

export interface SessionSearchResult {
  session: Session
  /** 命中消息内容时展示的一小段上下文，命中标题时为 undefined。 */
  snippet?: string
}

function flatten(text: string): string {
  return text.replace(/[#*_`>|]+/g, ' ').replace(/\s+/g, ' ').trim()
}

function buildSnippet(text: string, query: string): string {
  const content = flatten(text)
  const index = content.toLowerCase().indexOf(query)
  const start = Math.max(0, (index >= 0 ? index : 0) - 18)
  const end = Math.min(content.length, start + 76)
  const slice = content.slice(start, end)
  return `${start > 0 ? '…' : ''}${slice}${end < content.length ? '…' : ''}`
}

/**
 * 任务搜索：同时匹配标题与消息正文，命中正文时返回上下文片段。
 * 空查询返回全部，保持会话原有排序。
 */
export function searchSessions(sessions: Session[], rawQuery: string): SessionSearchResult[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return sessions.map((session) => ({ session }))
  const results: SessionSearchResult[] = []
  for (const session of sessions) {
    if (session.title.toLowerCase().includes(query)) {
      results.push({ session })
      continue
    }
    const matched = session.messages.find((message) => message.content?.toLowerCase().includes(query))
    if (matched) results.push({ session, snippet: buildSnippet(matched.content, query) })
  }
  return results
}
