import { afterEach, describe, expect, it, vi } from 'vitest'
import { StreamingMessage } from '../src/main/agent/stream-message'
import type { Message } from '../src/shared/types'

afterEach(() => vi.useRealTimers())

describe('streaming message', () => {
  it('throttles live updates and keeps provider reasoning separate', () => {
    vi.useFakeTimers()
    const messages: Message[] = []
    const stream = new StreamingMessage('session', 'assistant', undefined, (message) => messages.push(message))
    stream.onStream({ type: 'start' })
    stream.onStream({ type: 'reasoning', delta: '先分析' })
    stream.onStream({ type: 'content', delta: '你好' })
    expect(messages).toHaveLength(0)
    vi.advanceTimersByTime(50)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({ content: '你好', reasoning: '先分析', status: 'streaming' })
    stream.onStream({ type: 'content', delta: '，世界' })
    const completed = stream.complete('fallback')
    expect(completed).toMatchObject({ content: '你好，世界', reasoning: '先分析', status: 'completed' })
    expect(completed.id).toBe(messages[0].id)
  })
  it('uses the final response when no content was streamed', () => {
    const stream = new StreamingMessage('session', 'assistant', 'coordinator', () => undefined)
    expect(stream.complete('最终结果').content).toBe('最终结果')
  })
})
