/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ModelClient,
  TRANSIENT_RETRY_LIMIT,
  isRetryableModelError,
  isTransientTransportError,
  retryBackoffDelay,
} from '../src/main/agent/model'
import { AI_MATE_PROVIDER_NAME } from '../src/shared/providers'
import type { ProviderSettings } from '../src/shared/types'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function provider(): ProviderSettings {
  return { name: AI_MATE_PROVIDER_NAME, baseURL: 'http://localhost:8080/v1', model: 'qwen-plus', hasApiKey: true, temperature: 0.3, maxTokens: 4096 }
}

function jsonOk(content = '完成'): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

/** 一个在读取阶段中断的 SSE 流，模拟上游在首个数据帧前就断开（此时重试是安全的）。 */
function brokenStream(): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.error(new Error('Response payload is not completed: <TransferEncodingError: 400>'))
    },
  })
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

describe('transient transport error classification', () => {
  it('recognises truncated SSE / connection reset style failures', () => {
    expect(isTransientTransportError(new Error('Response payload is not completed: <TransferEncodingError: 400>'))).toBe(true)
    expect(isTransientTransportError(new Error('fetch failed: ECONNRESET'))).toBe(true)
    expect(isTransientTransportError(new Error('terminated'))).toBe(true)
    expect(isTransientTransportError(new Error('网络异常，连接中断'))).toBe(true)
  })

  it('does not treat user cancellation, auth or configuration errors as transient', () => {
    const abort = new Error('任务已取消')
    abort.name = 'AbortError'
    expect(isTransientTransportError(abort)).toBe(false)
    expect(isTransientTransportError(new Error('模型服务返回 401：invalid token'))).toBe(false)
    expect(isTransientTransportError(new Error('尚未配置模型 API Key'))).toBe(false)
    expect(isTransientTransportError(new Error('请在设置中填写有效的模型服务地址'))).toBe(false)
  })

  it('flags retryable HTTP statuses and computes exponential backoff', () => {
    expect(isRetryableModelError(Object.assign(new Error('模型服务返回 503'), { name: 'RetryableHTTP503' }))).toBe(true)
    expect(isRetryableModelError(Object.assign(new Error('模型服务返回 429'), { name: 'RetryableHTTP429' }))).toBe(true)
    expect(isRetryableModelError(new Error('模型服务返回 400'))).toBe(false)
    expect(retryBackoffDelay(0)).toBe(500)
    expect(retryBackoffDelay(1)).toBe(1000)
  })
})

describe('ModelClient transient retry', () => {
  it('retries a truncated non-streaming response and then succeeds', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('fetch failed: ECONNRESET'))
      .mockResolvedValueOnce(jsonOk('恢复后的内容'))
    vi.stubGlobal('fetch', fetchMock)
    const result = await new ModelClient(provider(), 'secret').complete([{ role: 'user', content: 'hi' }])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.content).toBe('恢复后的内容')
  })

  it('retries a 503 from the gateway with backoff before recovering', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(jsonOk())
    vi.stubGlobal('fetch', fetchMock)
    const started = Date.now()
    await new ModelClient(provider(), 'secret').complete([{ role: 'user', content: 'hi' }])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(Date.now() - started).toBeGreaterThanOrEqual(450)
  })

  it('does not retry auth errors (401/403)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('unauthorized', { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(new ModelClient(provider(), 'secret').complete([{ role: 'user', content: 'hi' }])).rejects.toThrow(/401/)
    // 鉴权失败只走一次，既不触发传输重试，也不触发参数降级重试。
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not treat a 400 business error as a transport retry', async () => {
    // 均衡模式现在会显式下发 reasoning_effort，400 时只做一次参数降级重试，
    // 降级后仍失败必须按业务错误抛出，绝不进入传输层退避重试。
    const fetchMock = vi.fn().mockResolvedValue(new Response('bad request', { status: 400 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(new ModelClient(provider(), 'secret').complete(
      [{ role: 'user', content: 'hi' }], [], undefined, false, 120000, undefined, 'thinking',
    )).rejects.toThrow(/400/)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const secondBody = JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body))
    expect(secondBody.reasoning_effort).toBeUndefined()
    expect(isRetryableModelError(new Error('模型服务返回 400：bad request'))).toBe(false)
  })

  it('gives up after exhausting the retry budget on a persistent transport failure', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('terminated'))
    vi.stubGlobal('fetch', fetchMock)
    await expect(new ModelClient(provider(), 'secret').complete([{ role: 'user', content: 'hi' }])).rejects.toThrow('terminated')
    expect(fetchMock).toHaveBeenCalledTimes(1 + TRANSIENT_RETRY_LIMIT)
  })

  it('retries a broken stream before any content is emitted', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(brokenStream())
      .mockResolvedValueOnce(jsonOk('重连成功'))
    vi.stubGlobal('fetch', fetchMock)
    const events: string[] = []
    const result = await new ModelClient(provider(), 'secret').complete(
      [{ role: 'user', content: 'hi' }], [], undefined, false, 120000,
      (event) => events.push(event.type),
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.content).toBe('重连成功')
    // 重试只应让下游收到一次 start。
    expect(events.filter((type) => type === 'start')).toHaveLength(1)
  })

  it('does not retry a stream once substantive content already reached the UI', async () => {
    // pull 回调保证首帧被真正读取后再中断，模拟已向界面输出正文后连接被切断。
    let pulls = 0
    const partialThenBroken = new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1
        if (pulls === 1) {
          controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"已输出的正文"}}]}\n\n'))
        } else {
          controller.error(new Error('Response payload is not completed'))
        }
      },
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
    const fetchMock = vi.fn().mockResolvedValue(partialThenBroken)
    vi.stubGlobal('fetch', fetchMock)
    await expect(new ModelClient(provider(), 'secret').complete(
      [{ role: 'user', content: 'hi' }], [], undefined, false, 120000, () => undefined,
    )).rejects.toThrow(/payload is not completed/i)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('stops retrying when the caller aborts the task', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn().mockImplementation(async () => {
      controller.abort()
      throw new Error('terminated')
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(new ModelClient(provider(), 'secret').complete([{ role: 'user', content: 'hi' }], [], controller.signal)).rejects.toThrow('任务已取消')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
