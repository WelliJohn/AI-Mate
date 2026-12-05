/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { AsrProviderKind } from '../../shared/asr-types'
import { ASR_TEMPLATES } from '../../shared/asr-types'
import type { ModelListOption, ModelListResult } from '../../shared/model-catalog'
import type { VideoProviderKind } from '../../shared/video-types'
import { VIDEO_TEMPLATES } from '../../shared/video-types'
import { nativeDashScopeBase } from '../asr/adapters/dashscope'

/**
 * 从厂商接口拉取可用模型，并按客户端当前能力做过滤。
 *
 * 设计原则：
 * - 能拉到就展示真实清单，用户点击即可填入模型 ID；
 * - 拉不到就回退到内置推荐，并说明原因，输入框始终允许手动填写；
 * - 只展示当前适配器确实支持的模型，避免用户选到一个必然失败的名字。
 */

type Fetcher = typeof fetch

interface DashScopeModel {
  model?: string
  name?: string
  capabilities?: string[]
  inference_metadata?: {
    request_modality?: string[]
    response_modality?: string[]
  }
  published_time?: string
}

interface CatalogCacheEntry {
  expiresAt: number
  models: DashScopeModel[]
}

const CACHE_TTL_MS = 5 * 60 * 1000
const asrCatalogCache = new Map<string, CatalogCacheEntry>()
const videoCatalogCache = new Map<string, CatalogCacheEntry>()

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function normalizeBaseURL(value: string): string {
  const base = String(value || '').trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(base)) throw new Error('服务地址需以 http:// 或 https:// 开头')
  return base
}

function modelsEndpoint(baseURL: string): string {
  const base = normalizeBaseURL(baseURL)
  if (/\/models$/i.test(base)) return base
  return `${base}/models`
}

function compatibleDashScopeBase(baseURL: string): string {
  const base = normalizeBaseURL(baseURL)
  if (/\/compatible-mode\/v1$/i.test(base)) return base
  if (/\/api\/v1$/i.test(base)) return base.replace(/\/api\/v1$/i, '/compatible-mode/v1')
  if (/^https?:\/\/[^/]+$/i.test(base)) return `${base}/compatible-mode/v1`
  return base
}

async function requestJSON(url: string, apiKey: string | undefined, fetcher: Fetcher, timeoutMs = 15000): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('拉取模型清单超时')), timeoutMs)
  try {
    const response = await fetcher(url, {
      headers: {
        Accept: 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      signal: controller.signal,
    })
    if (!response.ok) {
      const body = (await response.text()).slice(0, 300)
      throw new Error(`模型服务返回 ${response.status}${body ? `：${body}` : ''}`)
    }
    return await response.json()
  } catch (error) {
    if (error instanceof Error && (error.name === 'AbortError' || /aborted/i.test(error.message))) {
      throw new Error('拉取模型清单超时，请检查网络或代理')
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function builtinResult(models: string[], message: string): ModelListResult {
  return {
    models: models.map((id) => ({ id })),
    source: 'builtin',
    message,
  }
}

function failureResult(error: unknown, fallback: string[], hint: string): ModelListResult {
  const reason = error instanceof Error ? error.message : String(error)
  return builtinResult(fallback, `自动拉取失败：${reason}。${hint}`)
}

function modelIdsFromPayload(payload: unknown): string[] {
  const ids: string[] = []
  const push = (value: unknown) => {
    if (typeof value === 'string' && value.trim()) ids.push(value.trim())
  }
  const root = asRecord(payload)
  if (!root) return ids
  const data = root.data
  if (Array.isArray(data)) {
    for (const item of data) {
      if (typeof item === 'string') push(item)
      else {
        const record = asRecord(item)
        push(record?.id ?? record?.model ?? record?.name)
      }
    }
  }
  for (const key of ['models', 'output']) {
    const value = root[key]
    if (Array.isArray(value)) {
      for (const item of value) {
        const record = asRecord(item)
        push(record?.id ?? record?.model ?? record?.name)
      }
    } else {
      const record = asRecord(value)
      const nested = record?.models
      if (Array.isArray(nested)) {
        for (const item of nested) {
          const model = asRecord(item)
          push(model?.id ?? model?.model ?? model?.name)
        }
      }
    }
  }
  return [...new Set(ids)]
}

async function fetchDashScopeCatalog(baseURL: string, apiKey: string | undefined, fetcher: Fetcher, cache: Map<string, CatalogCacheEntry>): Promise<DashScopeModel[]> {
  const base = nativeDashScopeBase(baseURL)
  const cacheKey = `${base}::${apiKey || 'anonymous'}`
  const cached = cache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached.models

  const pageURL = (page: number) => `${base}/models?page_size=100&page_no=${page}`
  const first = asRecord(await requestJSON(pageURL(1), apiKey, fetcher))
  const output = asRecord(first?.output)
  const models = Array.isArray(output?.models) ? output.models as DashScopeModel[] : []
  const total = Number(output?.total) || models.length
  const pageSize = Number(output?.page_size) || 100
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (pages > 1) {
    const rest = await Promise.all(
      Array.from({ length: pages - 1 }, (_, index) => requestJSON(pageURL(index + 2), apiKey, fetcher)),
    )
    for (const payload of rest) {
      const nested = asRecord(asRecord(payload)?.output)
      if (Array.isArray(nested?.models)) models.push(...nested.models as DashScopeModel[])
    }
  }
  cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, models })
  return models
}

function dashScopeOptions(models: DashScopeModel[]): ModelListOption[] {
  return models
    .map((item) => ({
      id: String(item.model || '').trim(),
      label: String(item.name || '').trim() || undefined,
      note: Array.isArray(item.capabilities) ? item.capabilities.join(' / ') : undefined,
    }))
    .filter((item) => item.id)
}

function sortPreferred(options: ModelListOption[], preferred: string[]): ModelListOption[] {
  const rank = new Map(preferred.map((id, index) => [id, index]))
  return [...options].sort((left, right) => {
    const leftRank = rank.get(left.id) ?? Number.MAX_SAFE_INTEGER
    const rightRank = rank.get(right.id) ?? Number.MAX_SAFE_INTEGER
    if (leftRank !== rightRank) return leftRank - rightRank
    return right.id.localeCompare(left.id)
  })
}

/** 百炼原生清单失败时，尝试 OpenAI 兼容的 /models，至少给出手动输入之外的候选。 */
async function fetchDashScopeCompatibleOptions(baseURL: string, apiKey: string | undefined, fetcher: Fetcher): Promise<ModelListOption[]> {
  const payload = await requestJSON(`${compatibleDashScopeBase(baseURL)}/models`, apiKey, fetcher)
  return modelIdsFromPayload(payload).map((id) => ({ id }))
}

export interface AsrModelCatalogInput {
  kind: AsrProviderKind
  baseURL: string
  apiKey?: string
  appId?: string
  resourceId?: string
}

export async function listAsrModels(input: AsrModelCatalogInput, fetcher: Fetcher = fetch): Promise<ModelListResult> {
  const template = ASR_TEMPLATES.find((item) => item.kind === input.kind)
  const fallback = template?.models || []

  if (input.kind === 'xfyun') {
    return builtinResult(fallback.length ? fallback : ['iat'], '讯飞语音听写使用固定引擎 iat，可直接手动填写模型 ID。')
  }
  if (input.kind === 'volcengine') {
    return builtinResult(fallback.length ? fallback : ['bigmodel'], '火山语音识别使用 bigmodel 引擎，资源 ID 决定版本；可直接手动填写模型 ID。')
  }

  if (input.kind === 'dashscope') {
    try {
      const catalog = await fetchDashScopeCatalog(input.baseURL, input.apiKey, fetcher, asrCatalogCache)
      const supported = dashScopeOptions(catalog).filter((item) =>
        (item.note || '').split(' / ').includes('ASR')
        && (/^qwen-audio-3\.[01]-asr-flash$/i.test(item.id) || /^qwen3-asr-flash$/i.test(item.id)),
      )
      if (supported.length) {
        const options = sortPreferred(supported, ['qwen-audio-3.1-asr-flash', 'qwen3-asr-flash', 'qwen-audio-3.0-asr-flash'])
        return { models: options, source: 'remote', message: `已从百炼拉取 ${options.length} 个可用的语音识别模型。` }
      }
      return builtinResult(fallback, '百炼未返回客户端已适配的 ASR 模型，已显示内置推荐；可手动填写模型 ID。')
    } catch (error) {
      try {
        const options = await fetchDashScopeCompatibleOptions(input.baseURL, input.apiKey, fetcher)
        const supported = options.filter((item) => /asr|speech|paraformer|sensevoice/i.test(item.id))
        if (supported.length) {
          return { models: supported, source: 'remote', message: `已从兼容接口拉取 ${supported.length} 个语音相关模型，请确认模型支持转写。` }
        }
      } catch {
        // 原生与兼容接口都失败时走统一回退。
      }
      return failureResult(error, fallback, '已显示内置推荐，可继续手动填写模型 ID。')
    }
  }

  try {
    const payload = await requestJSON(modelsEndpoint(input.baseURL), input.apiKey, fetcher)
    const all = modelIdsFromPayload(payload).map((id) => ({ id }))
    const preferred = all.filter((item) => /whisper|transcribe|asr|speech|audio/i.test(item.id))
    const options = preferred.length ? preferred : all
    if (!options.length) return builtinResult(fallback, '服务返回的模型清单为空，可手动填写模型 ID。')
    return {
      models: options,
      source: 'remote',
      message: preferred.length
        ? `已从 /models 拉取 ${options.length} 个语音相关模型。`
        : `已从 /models 拉取 ${options.length} 个模型，请选择支持转写的模型。`,
    }
  } catch (error) {
    return failureResult(error, fallback, '已显示内置推荐，可继续手动填写模型 ID。')
  }
}

export interface VideoModelCatalogInput {
  kind: VideoProviderKind
  baseURL: string
  apiKey?: string
}

export async function listVideoModels(input: VideoModelCatalogInput, fetcher: Fetcher = fetch): Promise<ModelListResult> {
  const template = VIDEO_TEMPLATES.find((item) => item.kind === input.kind)
  const fallback = template?.models || []

  if (input.kind === 'dashscope-wan') {
    try {
      const catalog = await fetchDashScopeCatalog(input.baseURL, input.apiKey, fetcher, videoCatalogCache)
      const supported = dashScopeOptions(catalog).filter((item) => {
        if (!/^wan2\.[67]-t2v/i.test(item.id)) return false
        return (item.note || '').split(' / ').includes('VG')
      })
      if (supported.length) {
        const options = sortPreferred(supported, ['wan2.7-t2v', 'wan2.7-t2v-2026-06-12', 'wan2.6-t2v'])
        return { models: options, source: 'remote', message: `已从百炼拉取 ${options.length} 个文生视频模型（仅显示 t2v）。` }
      }
      return builtinResult(fallback, '百炼未返回客户端已适配的文生视频模型，已显示内置推荐；可手动填写模型 ID。')
    } catch (error) {
      return failureResult(error, fallback, '已显示内置推荐，可继续手动填写模型 ID。')
    }
  }

  try {
    const payload = await requestJSON(modelsEndpoint(input.baseURL), input.apiKey, fetcher)
    const all = modelIdsFromPayload(payload).map((id) => ({ id }))
    const preferred = all.filter((item) => /seedance|video|doubao/i.test(item.id))
    const options = preferred.length ? preferred : all
    if (!options.length) return builtinResult(fallback, '服务返回的模型清单为空，可手动填写模型 ID。')
    return {
      models: options,
      source: 'remote',
      message: preferred.length
        ? `已从火山方舟拉取 ${options.length} 个视频相关模型。`
        : `未识别出视频模型，已返回全部 ${options.length} 个模型，请手动确认。`,
    }
  } catch (error) {
    return failureResult(error, fallback, '已显示内置推荐，可继续手动填写模型 ID。')
  }
}
