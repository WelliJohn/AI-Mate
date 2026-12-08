/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { describe, expect, it, vi } from 'vitest'
import type { ProviderSettings } from '../src/shared/types'
import {
  DEFAULT_MAX_MODEL_CLIENTS,
  createModelClientPool,
  modelCacheKey,
  type ResolvedModelTarget,
} from '../src/main/agent/model-pool'
import type { ModelUsageHandler } from '../src/main/agent/model'

function settings(patch: Partial<ProviderSettings> = {}): ProviderSettings {
  return {
    name: '测试服务',
    baseURL: 'https://example.com/v1',
    model: 'demo-model',
    hasApiKey: true,
    temperature: 0.3,
    maxTokens: 4096,
    ...patch,
  }
}

function target(patch: Partial<ResolvedModelTarget> = {}): ResolvedModelTarget {
  return { settings: settings(patch.settings), apiKey: patch.apiKey ?? 'sk-secret-abcdefghijklmn', ...patch }
}

type HookedClient = { hooks: { onUsage?: ModelUsageHandler } }

describe('model client pool', () => {
  it('reuses one client for identical settings and key', () => {
    const resolve = vi.fn(() => target())
    const pool = createModelClientPool({ resolve })
    const first = pool.acquire()
    const second = pool.acquire()
    expect(second).toBe(first)
    expect(resolve).toHaveBeenCalledTimes(2)
  })
  it('counts hits and misses', () => {
    const pool = createModelClientPool({ resolve: () => target() })
    pool.acquire()
    pool.acquire()
    pool.acquire()
    expect(pool.stats()).toMatchObject({ hits: 2, misses: 1, size: 1 })
  })
  it('creates a new client when the api key changes', () => {
    let apiKey = 'sk-aaaaaaaaaaaaaaaa'
    const pool = createModelClientPool({ resolve: () => target({ apiKey }) })
    const first = pool.acquire()
    apiKey = 'sk-bbbbbbbbbbbbbbbb'
    expect(pool.acquire()).not.toBe(first)
    expect(pool.stats()).toMatchObject({ misses: 2, size: 2 })
  })
  it('creates a new client when the model changes', () => {
    let model = 'demo-model'
    const pool = createModelClientPool({ resolve: () => target({ settings: settings({ model }) }) })
    const first = pool.acquire()
    model = 'other-model'
    expect(pool.acquire()).not.toBe(first)
  })
  it('creates a new client when sampling parameters change', () => {
    let temperature = 0.3
    const pool = createModelClientPool({ resolve: () => target({ settings: settings({ temperature }) }) })
    const first = pool.acquire()
    temperature = 0.9
    expect(pool.acquire()).not.toBe(first)
  })
  it('throws a user-facing error when no provider is configured', () => {
    const pool = createModelClientPool({ resolve: () => undefined })
    expect(() => pool.acquire()).toThrow('尚未配置模型服务')
  })
  it('supports a custom missing-provider message', () => {
    const pool = createModelClientPool({ resolve: () => undefined, missingProviderMessage: '请先添加模型服务' })
    expect(() => pool.acquire()).toThrow('请先添加模型服务')
  })
  it('evicts the least recently used client beyond the cap', () => {
    let model = 'm-1'
    const pool = createModelClientPool({ maxClients: 2, resolve: () => target({ settings: settings({ model }) }) })
    const first = pool.acquire()
    model = 'm-2'
    pool.acquire()
    model = 'm-3'
    const third = pool.acquire()
    expect(pool.stats()).toMatchObject({ evictions: 1, size: 2 })
    // 最久未使用的 m-1 已被淘汰：同配置再次取用会得到新实例。
    model = 'm-1'
    const again = pool.acquire()
    expect(again).not.toBe(first)
    expect(again).not.toBe(third)
    expect(pool.stats().size).toBe(2)
  })
  it('keeps a recently used client and evicts the stale one', () => {
    let model = 'm-a'
    const pool = createModelClientPool({ maxClients: 2, resolve: () => target({ settings: settings({ model }) }) })
    const a = pool.acquire()
    model = 'm-b'
    const b = pool.acquire()
    model = 'm-a'
    expect(pool.acquire()).toBe(a)
    model = 'm-c'
    pool.acquire()
    expect(pool.stats()).toMatchObject({ evictions: 1, size: 2 })
    model = 'm-a'
    expect(pool.acquire()).toBe(a)
    model = 'm-b'
    expect(pool.acquire()).not.toBe(b)
  })
  it('clear() drops every cached client', () => {
    const pool = createModelClientPool({ resolve: () => target() })
    const first = pool.acquire()
    pool.clear()
    expect(pool.acquire()).not.toBe(first)
    expect(pool.stats()).toMatchObject({ size: 1, misses: 2 })
  })
  it('rebinds the usage handler on every acquisition', () => {
    const pool = createModelClientPool({ resolve: () => target() })
    const firstHandler: ModelUsageHandler = () => undefined
    const secondHandler: ModelUsageHandler = () => undefined
    const first = pool.acquire(firstHandler)
    const second = pool.acquire(secondHandler)
    expect(second).toBe(first)
    expect((first as unknown as HookedClient).hooks.onUsage).toBe(secondHandler)
  })
  it('routes auth failures back with the provider settings', () => {
    const onAuthFailure = vi.fn()
    const onSuccess = vi.fn()
    const pool = createModelClientPool({ resolve: () => target(), onAuthFailure, onSuccess })
    const client = pool.acquire() as unknown as { hooks: { onAuthFailure: (message: string) => void; onSuccess: () => void } }
    client.hooks.onAuthFailure('401 未授权')
    client.hooks.onSuccess()
    expect(onAuthFailure).toHaveBeenCalledWith(expect.objectContaining({ name: '测试服务' }), '401 未授权')
    expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ model: 'demo-model' }))
  })
  it('produces a stable cache key for identical targets', () => {
    expect(modelCacheKey(target())).toBe(modelCacheKey(target()))
    expect(modelCacheKey(target())).toHaveLength(64)
  })
  it('never exposes the plaintext api key in the cache key', () => {
    const key = modelCacheKey(target({ apiKey: 'sk-super-secret-value-123456' }))
    expect(key).not.toContain('sk-super-secret')
    expect(key).not.toContain('super-secret-value')
  })
  it('changes the cache key when the api key changes', () => {
    expect(modelCacheKey(target({ apiKey: 'sk-aaaa' }))).not.toBe(modelCacheKey(target({ apiKey: 'sk-bbbb' })))
  })
  it('changes the cache key when the base url changes', () => {
    const first = modelCacheKey(target())
    const second = modelCacheKey(target({ settings: settings({ baseURL: 'https://other.example.com/v1' }) }))
    expect(first).not.toBe(second)
  })
  it('distinguishes keyless targets from keyed targets', () => {
    expect(modelCacheKey(target({ apiKey: undefined }))).not.toBe(modelCacheKey(target()))
  })
  it('defaults to the shared pool capacity', () => {
    expect(DEFAULT_MAX_MODEL_CLIENTS).toBe(8)
    let index = 0
    const pool = createModelClientPool({ resolve: () => target({ settings: settings({ model: `m-${index += 1}` }) }) })
    for (let i = 0; i < 12; i += 1) pool.acquire()
    expect(pool.stats()).toMatchObject({ misses: 12, size: 8, evictions: 4 })
  })
  it('resolves the provider on every acquisition so switches take effect immediately', () => {
    const resolve = vi.fn(() => target())
    const pool = createModelClientPool({ resolve })
    pool.acquire()
    pool.acquire()
    expect(resolve).toHaveBeenCalledTimes(2)
  })
  it('supports reconfigured targets after clear without losing stats history', () => {
    const pool = createModelClientPool({ resolve: () => target() })
    pool.acquire()
    pool.acquire()
    pool.clear()
    pool.acquire()
    const stats = pool.stats()
    expect(stats.hits).toBe(1)
    expect(stats.misses).toBe(2)
    expect(stats.size).toBe(1)
  })
})
