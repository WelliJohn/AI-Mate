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
import { isContentPolicyError, normalizeModelError, type ModelClient, type ModelMessage } from '../src/main/agent/model'
import { prepareContentPolicyRetry, ToolExecutor } from '../src/main/agent/executor'
import { Store } from '../src/main/services/store'
import { McpManager } from '../src/main/services/mcp'

describe('content policy recovery', () => {
  it('recognizes upstream moderation errors and returns an actionable Chinese message', () => {
    const raw = new Error("litellm.BadRequestError: OpenAIException - Input text data may contain inappropriate content. No fallback was attempted.")
    expect(isContentPolicyError(raw)).toBe(true)
    expect(isContentPolicyError(new Error('unsupported parameter'))).toBe(false)
    const normalized = normalizeModelError(raw).message
    expect(normalized).toContain('内容安全审核')
    expect(normalized).toContain('缩小检索范围')
    expect(normalized).not.toContain('litellm')
  })

  it('removes only raw web_fetch content and preserves the tool-call chain', () => {
    const messages: ModelMessage[] = [
      { role: 'system', content: 'system' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'web-1', type: 'function', function: { name: 'web_fetch', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'web-1', name: 'web_fetch', content: 'irrelevant raw search page' },
      { role: 'tool', tool_call_id: 'file-1', name: 'read_file', content: 'reliable local content' },
    ]
    expect(prepareContentPolicyRetry(messages)).toBe(1)
    expect(messages[1].tool_calls?.[0].id).toBe('web-1')
    expect(messages[2].tool_call_id).toBe('web-1')
    expect(messages[2].content).toContain('已省略')
    expect(messages[3].content).toBe('reliable local content')
    expect(messages.at(-1)).toMatchObject({ role: 'user' })
    expect(String(messages.at(-1)?.content)).toContain('不要编造')
  })

  it('does not rewrite a conversation without web content', () => {
    const messages: ModelMessage[] = [{ role: 'user', content: 'ordinary question' }]
    expect(prepareContentPolicyRetry(messages)).toBe(0)
    expect(messages).toHaveLength(1)
  })

  it('recovers an agent run after raw web content triggers upstream moderation', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-content-policy-'))
    try {
      const store = new Store(root)
      const session = store.createSession({ id: 'session', title: '招聘查询', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
      const initialMessages: ModelMessage[] = [
        { role: 'user', content: '查询杭州国企财务负责人招聘' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'web-1', type: 'function', function: { name: 'web_fetch', arguments: '{"url":"https://example.com"}' } }] },
        { role: 'tool', tool_call_id: 'web-1', name: 'web_fetch', content: '搜索页混入与招聘无关的原始网页内容' },
      ]
      let calls = 0
      let retryMessages: ModelMessage[] = []
      const model = {
        complete: async (messages: ModelMessage[]) => {
          calls += 1
          if (calls === 1) throw new Error('OpenAIException - Input text data may contain inappropriate content')
          retryMessages = structuredClone(messages)
          return { content: '已根据剩余可靠信息整理结果', toolCalls: [] }
        },
      } as unknown as ModelClient
      const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
      const result = await executor.run(session, 'run', initialMessages, [], new AbortController().signal)
      expect(result).toBe('已根据剩余可靠信息整理结果')
      expect(calls).toBe(2)
      expect(retryMessages.find((message) => message.role === 'tool')?.content).toContain('已省略')
      expect(retryMessages.at(-1)?.content).toContain('不要编造')
      expect(store.getSession(session.id).activityLog?.some((activity) => activity.label.includes('内容触发上游审核'))).toBe(true)
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
