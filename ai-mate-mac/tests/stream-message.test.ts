/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { StreamingMessage } from '../src/main/agent/stream-message'
import type { Message } from '../src/shared/types'

afterEach(() => vi.useRealTimers())

async function completeWithReplay(stream: StreamingMessage, fallback: string): Promise<Message> {
  const completion = stream.complete(fallback)
  await vi.advanceTimersByTimeAsync(10000)
  return completion
}

describe('streaming message', () => {
  it('throttles live updates and keeps provider reasoning separate', async () => {
    vi.useFakeTimers()
    const messages: Message[] = []
    const stream = new StreamingMessage('session', 'assistant', undefined, (message) => messages.push(message))
    stream.onStream({ type: 'start' })
    stream.onStream({ type: 'reasoning', delta: '先分析' })
    stream.onStream({ type: 'content', delta: '你好' })
    expect(messages).toHaveLength(0)
    vi.advanceTimersByTime(50)
    expect(messages).toHaveLength(1)
    // 第一轮保守按工具阶段处理，渲染层不会把过程内容放进主回答区
    expect(messages[0]).toMatchObject({ content: '你好', reasoning: '先分析', status: 'streaming', streamPhase: 'tool' })
    stream.onStream({ type: 'content', delta: '，世界' })
    // 第一轮无工具调用，轮次结束即确认为正式答案
    stream.onStream({ type: 'round_end', hasToolCalls: false })
    const completed = await completeWithReplay(stream, 'fallback')
    expect(completed).toMatchObject({ content: '你好，世界', reasoning: '先分析', status: 'completed' })
    expect(completed.streamPhase).toBeUndefined()
    expect(completed.id).toBe(messages[0].id)
  })

  it('never flashes buffered narration even when a tool call starts after a long delay', async () => {
    vi.useFakeTimers()
    const messages: Message[] = []
    const stream = new StreamingMessage('session', 'assistant', undefined, (message) => messages.push(message))
    stream.onStream({ type: 'start' })
    stream.onStream({ type: 'reasoning', delta: '需要先确定城市' })
    stream.onStream({ type: 'content', delta: '我试着通过 IP 查一下位置。' })
    stream.onStream({ type: 'tool_calls_start' })
    stream.onStream({ type: 'round_end', hasToolCalls: true })

    // 第二轮先输出文字，很久以后才发起工具调用；等待期间也不能乐观上屏
    stream.onStream({ type: 'start' })
    stream.onStream({ type: 'content', delta: '我再核对一下天气数据。' })
    vi.advanceTimersByTime(5000)
    expect(messages.at(-1)).toMatchObject({ content: '', streamPhase: 'answer' })
    expect(messages.every((message) => !message.content.includes('我再核对一下天气数据。'))).toBe(true)
    stream.onStream({ type: 'tool_calls_start' })
    vi.advanceTimersByTime(50)
    expect(messages.at(-1)).toMatchObject({ content: '', streamPhase: 'tool' })
    expect(messages.at(-1)?.reasoning).toContain('我再核对一下天气数据。')
    expect(messages.every((message) => !message.content.includes('我再核对一下天气数据。'))).toBe(true)
    stream.onStream({ type: 'round_end', hasToolCalls: true })

    // 第三轮答案先完整缓冲，确认无工具后再连续流式展示
    stream.onStream({ type: 'start' })
    stream.onStream({ type: 'content', delta: '## 杭州天气\n\n' })
    vi.advanceTimersByTime(5000)
    expect(messages.at(-1)).toMatchObject({ content: '', streamPhase: 'answer' })
    stream.onStream({ type: 'content', delta: '今天小雨转阴。' })
    vi.advanceTimersByTime(50)
    expect(messages.at(-1)?.content || '').not.toContain('杭州天气')
    stream.onStream({ type: 'round_end', hasToolCalls: false })
    const completed = await completeWithReplay(stream, 'fallback')
    expect(completed.content).toBe('## 杭州天气\n\n今天小雨转阴。')
    expect(completed.reasoning).toContain('我再核对一下天气数据。')
  })

  it('buffers until round end and then streams the confirmed answer in chunks', async () => {
    vi.useFakeTimers()
    const messages: Message[] = []
    const stream = new StreamingMessage('session', 'assistant', undefined, (message) => messages.push(message))
    stream.onStream({ type: 'start' })
    stream.onStream({ type: 'reasoning', delta: '需要先确定城市' })
    stream.onStream({ type: 'content', delta: '我试着通过 IP 查一下位置。' })
    stream.onStream({ type: 'tool_calls_start' })
    stream.onStream({ type: 'round_end', hasToolCalls: true })
    vi.advanceTimersByTime(50)
    expect(messages.at(-1)).toMatchObject({ content: '', streamPhase: 'tool' })

    stream.onStream({ type: 'start' })
    stream.onStream({ type: 'reasoning', delta: '核对当前天气和后续预报' })
    stream.onStream({ type: 'content', delta: '## 杭州天气\n\n' })
    vi.advanceTimersByTime(5000)
    expect(messages.at(-1)).toMatchObject({ content: '', streamPhase: 'answer' })
    stream.onStream({ type: 'content', delta: '今天小雨转阴，明后天逐渐转好。' })
    vi.advanceTimersByTime(50)
    expect(messages.at(-1)?.content).toBe('')
    stream.onStream({ type: 'round_end', hasToolCalls: false })
    const completion = stream.complete('不应使用的旧答案')
    await vi.advanceTimersByTimeAsync(50)
    const partial = messages.at(-1)?.content || ''
    expect(partial.length).toBeGreaterThan(0)
    expect(partial.length).toBeLessThan('## 杭州天气\n\n今天小雨转阴，明后天逐渐转好。'.length)
    await vi.advanceTimersByTimeAsync(10000)
    const completed = await completion
    expect(completed.content).toBe('## 杭州天气\n\n今天小雨转阴，明后天逐渐转好。')
    expect(completed.content).not.toContain('我试着通过 IP')
    expect(completed.reasoning).toContain('需要先确定城市')
    expect(completed.reasoning).toContain('我试着通过 IP 查一下位置')
    expect(completed.reasoning).toContain('核对当前天气和后续预报')
  })

  it('keeps first-round narration in reasoning when a later round supersedes it', async () => {
    vi.useFakeTimers()
    const messages: Message[] = []
    const stream = new StreamingMessage('session', 'assistant', undefined, (message) => messages.push(message))
    stream.onStream({ type: 'start' })
    stream.onStream({ type: 'content', delta: '尚未核对的初步答案' })
    stream.onStream({ type: 'start' })
    stream.onStream({ type: 'content', delta: '核对后的最终答案' })
    vi.advanceTimersByTime(5000)
    expect(messages.every((message) => !message.content.includes('核对后的最终答案'))).toBe(true)
    stream.onStream({ type: 'round_end', hasToolCalls: false })
    const completed = await completeWithReplay(stream, '核对后的最终答案')
    expect(completed.content).toBe('核对后的最终答案')
    expect(completed.reasoning).toBe('尚未核对的初步答案')
  })

  it('archives unconfirmed content when round_end reports tool calls without an earlier tool signal', async () => {
    vi.useFakeTimers()
    const messages: Message[] = []
    const stream = new StreamingMessage('session', 'assistant', undefined, (message) => messages.push(message))
    stream.onStream({ type: 'start' })
    stream.onStream({ type: 'tool_calls_start' })
    stream.onStream({ type: 'round_end', hasToolCalls: true })
    stream.onStream({ type: 'start' })
    stream.onStream({ type: 'content', delta: '这段文字之后才发现还要调用工具' })
    vi.advanceTimersByTime(5000)
    stream.onStream({ type: 'round_end', hasToolCalls: true })
    vi.advanceTimersByTime(50)
    expect(messages.at(-1)).toMatchObject({ content: '', streamPhase: 'tool' })
    expect(messages.at(-1)?.reasoning).toContain('这段文字之后才发现还要调用工具')
    expect(messages.every((message) => !message.content.includes('这段文字之后才发现还要调用工具'))).toBe(true)
  })

  it('archives a held verification draft into reasoning when more retrieval follows', async () => {
    vi.useFakeTimers()
    const messages: Message[] = []
    const stream = new StreamingMessage('session', 'assistant', undefined, (message) => messages.push(message))
    stream.onStream({ type: 'start' })
    stream.onStream({ type: 'content', delta: '我先检索资料。' })
    stream.onStream({ type: 'tool_calls_start' })
    stream.onStream({ type: 'round_end', hasToolCalls: true })
    stream.onStream({ type: 'start' })
    stream.holdAnswer()
    stream.onStream({ type: 'content', delta: '这是校核前的初步答案' })
    vi.advanceTimersByTime(5000)
    expect(messages.every((message) => !message.content.includes('初步答案'))).toBe(true)
    stream.onStream({ type: 'round_end', hasToolCalls: false })
    stream.archiveHeldAnswer()
    vi.advanceTimersByTime(50)
    expect(messages.at(-1)).toMatchObject({ content: '', streamPhase: 'tool' })
    expect(messages.at(-1)?.reasoning).toContain('这是校核前的初步答案')

    stream.onStream({ type: 'start' })
    stream.onStream({ type: 'content', delta: '校核后的最终答案' })
    vi.advanceTimersByTime(5000)
    expect(messages.at(-1)?.content || '').not.toContain('校核后的最终答案')
    stream.onStream({ type: 'round_end', hasToolCalls: false })
    vi.advanceTimersByTime(50)
    expect(messages.at(-1)).toMatchObject({ content: '', streamPhase: 'answer' })
    const completed = await completeWithReplay(stream, 'fallback')
    expect(completed.content).toBe('校核后的最终答案')
    expect(completed.reasoning).toContain('这是校核前的初步答案')
  })

  it('commits a held verification draft as the final answer when no more retrieval is needed', async () => {
    vi.useFakeTimers()
    const messages: Message[] = []
    const stream = new StreamingMessage('session', 'assistant', undefined, (message) => messages.push(message))
    stream.onStream({ type: 'start' })
    stream.onStream({ type: 'tool_calls_start' })
    stream.onStream({ type: 'round_end', hasToolCalls: true })
    stream.onStream({ type: 'start' })
    stream.holdAnswer()
    stream.onStream({ type: 'content', delta: '校核确认后的定稿答案' })
    vi.advanceTimersByTime(5000)
    expect(messages.every((message) => !message.content.includes('定稿答案'))).toBe(true)
    stream.onStream({ type: 'round_end', hasToolCalls: false })
    stream.commitHeldAnswer()
    vi.advanceTimersByTime(50)
    const completed = await completeWithReplay(stream, 'fallback')
    expect(completed.content).toBe('校核确认后的定稿答案')
    expect(completed.reasoning ?? '').not.toContain('校核确认后的定稿答案')
  })

  it('uses the final response when no content was streamed', async () => {
    const stream = new StreamingMessage('session', 'assistant', 'coordinator', () => undefined)
    expect((await stream.complete('最终结果')).content).toBe('最终结果')
  })
})
