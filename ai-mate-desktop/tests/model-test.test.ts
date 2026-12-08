/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { testModelProvider } from '../src/main/services/model-test'
import type { ProviderSettings } from '../src/shared/types'

const provider: ProviderSettings = { name: 'AI-Mate 网关', baseURL: 'http://localhost:8080/v1', model: 'qwen-plus', hasApiKey: true, temperature: 0.3, maxTokens: 4096 }
afterEach(() => vi.unstubAllGlobals())

describe('model connection test', () => {
  it('returns latency and the real model response with a bounded test request', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: '联调成功' } }] }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await testModelProvider(provider, 'secret')
    expect(result.success).toBe(true)
    expect(result.response).toBe('联调成功')
    expect(result.latency).toBeGreaterThanOrEqual(0)
    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body))
    expect(body.max_tokens).toBe(64)
    expect(body.temperature).toBe(0)
  })
  it('provides actionable authentication diagnostics', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('invalid api key', { status: 401 })))
    const result = await testModelProvider(provider, 'bad-key')
    expect(result.success).toBe(false)
    expect(result.message).toContain('鉴权失败')
    expect(result.message).toContain('API Key')
  })
  it('rejects an empty or incompatible response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: '' } }] }), { status: 200 })))
    const result = await testModelProvider(provider, 'secret')
    expect(result.success).toBe(false)
    expect(result.message).toContain('空内容')
  })
})
