/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { createHash } from 'node:crypto'
import type { ProviderSettings } from '../../shared/types'
import { ModelClient, type ModelUsageHandler } from './model'

export interface ResolvedModelTarget {
  settings: ProviderSettings
  apiKey?: string
}

export interface ModelPoolOptions {
  /** 每次取用时解析当前激活的模型服务；返回 undefined 表示尚未配置。 */
  resolve: () => ResolvedModelTarget | undefined
  onAuthFailure?: (settings: ProviderSettings, message: string) => void
  onSuccess?: (settings: ProviderSettings) => void
  /** 未配置模型服务时抛出的用户可读错误。 */
  missingProviderMessage?: string
  /** 连接池上限：超出后按最久未使用淘汰，避免配置反复切换导致实例堆积。 */
  maxClients?: number
}

export interface ModelPoolStats {
  hits: number
  misses: number
  evictions: number
  size: number
}

export interface ModelClientPool {
  acquire(onUsage?: ModelUsageHandler): ModelClient
  stats(): ModelPoolStats
  clear(): void
}

export const DEFAULT_MAX_MODEL_CLIENTS = 8

/**
 * 缓存键：只使用配置摘要 + API Key 的哈希，绝不把明文 Key 写进任何可观察结构。
 * 配置（服务地址 / 模型 / 温度 / 上下文长度）或 Key 任一变化都会得到新的客户端。
 */
export function modelCacheKey(target: ResolvedModelTarget): string {
  const digest = createHash('sha256')
  digest.update(JSON.stringify([
    target.settings.name,
    target.settings.baseURL,
    target.settings.model,
    target.settings.temperature,
    target.settings.maxTokens,
    target.settings.hasApiKey,
  ]))
  digest.update('|')
  digest.update(target.apiKey ? createHash('sha256').update(target.apiKey).digest('hex') : 'no-key')
  return digest.digest('hex')
}

/**
 * ModelClient 连接池：同配置的请求复用同一个客户端实例。
 *
 * 收益：一次会话里的多轮补全 / 工具调用不再反复 new ModelClient（每次都要从系统钥匙串解密 API Key），
 * 同时避免重复解析服务配置。用量回调通过 setUsageHandler 按次绑定，语义与每次新建一致。
 */
export function createModelClientPool(options: ModelPoolOptions): ModelClientPool {
  const maxClients = Math.max(1, options.maxClients ?? DEFAULT_MAX_MODEL_CLIENTS)
  const missingMessage = options.missingProviderMessage
    || '尚未配置模型服务，请先在「设置 → 模型服务」中添加一个模型服务'
  const cache = new Map<string, ModelClient>()
  const stats = { hits: 0, misses: 0, evictions: 0 }

  const acquire = (onUsage?: ModelUsageHandler): ModelClient => {
    const resolved = options.resolve()
    if (!resolved) throw new Error(missingMessage)
    const key = modelCacheKey(resolved)
    const cached = cache.get(key)
    if (cached) {
      stats.hits += 1
      // LRU：命中后移到队尾，淘汰时优先清理最久未使用的实例。
      cache.delete(key)
      cache.set(key, cached)
      cached.setUsageHandler(onUsage)
      return cached
    }
    stats.misses += 1
    const client = new ModelClient(resolved.settings, resolved.apiKey, {
      onAuthFailure: (message) => options.onAuthFailure?.(resolved.settings, message),
      onSuccess: () => options.onSuccess?.(resolved.settings),
      onUsage,
    })
    cache.set(key, client)
    while (cache.size > maxClients) {
      const oldest = cache.keys().next().value as string | undefined
      if (oldest === undefined) break
      cache.delete(oldest)
      stats.evictions += 1
    }
    return client
  }

  return {
    acquire,
    stats: () => ({ ...stats, size: cache.size }),
    clear: () => { cache.clear() },
  }
}
