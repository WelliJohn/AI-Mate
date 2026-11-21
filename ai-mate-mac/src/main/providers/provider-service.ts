/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { ModelClient } from '../agent/model'
import type { ProviderSettings, ModelTestResult } from '../../shared/types'
import { isKeylessAllowed, type ProviderHealth, type ProviderModel, type ProviderProfile } from './types'

/** 把单个 profile 解析为 ModelClient 入参（可指定临时模型/Key，用于测试草稿）。 */
export function toProviderSettings(
  profile: Pick<ProviderProfile, 'name' | 'baseURL' | 'temperature' | 'maxTokens'>,
  model: string,
): ProviderSettings {
  return {
    name: profile.name,
    baseURL: profile.baseURL,
    model,
    hasApiKey: false,
    temperature: profile.temperature,
    maxTokens: profile.maxTokens,
  }
}

/** 连通性测试：复用 ModelClient 发起一次最小对话，验证地址/Key/模型名。 */
export async function testProviderConnection(input: {
  name: string
  kind: ProviderProfile['kind']
  baseURL: string
  model: string
  apiKey?: string
  temperature?: number
  maxTokens?: number
}): Promise<ModelTestResult> {
  const baseURL = input.baseURL.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//.test(baseURL)) throw new Error('请填写有效的模型服务地址（http:// 或 https:// 开头）')
  if (!input.model.trim()) throw new Error('请填写模型名称或推理接入点 ID')
  if (!input.apiKey && !isKeylessAllowed(input.kind, baseURL)) {
    throw new Error('该模型服务需要 API Key，请填写后再测试；本地 Ollama / 本机网关可留空')
  }
  const settings = toProviderSettings(
    { name: input.name, baseURL, temperature: input.temperature ?? 0, maxTokens: input.maxTokens ?? 16 },
    input.model,
  )
  const client = new ModelClient(settings, input.apiKey || undefined)
  const started = Date.now()
  const result = await client.complete(
    [{ role: 'user', content: 'ping' }],
    [],
    undefined,
    false,
    30000,
    undefined,
    'fast',
  )
  const latency = Date.now() - started
  return {
    success: true,
    message: '连接正常',
    provider: input.name,
    model: input.model,
    latency,
    response: result.content.slice(0, 200),
  }
}

/** 拉取 OpenAI 兼容 /models 清单；不支持的端点返回空数组并给出提示，由 UI 降级为手填。 */
export async function fetchProviderModels(baseURL: string, apiKey?: string): Promise<{ models: ProviderModel[]; supported: boolean; message?: string }> {
  const root = baseURL.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//.test(root)) throw new Error('请填写有效的模型服务地址')
  const endpoint = root.endsWith('/models') ? root : `${root}/models`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('拉取模型清单超时')), 15000)
  try {
    const response = await fetch(endpoint, {
      headers: apiKey ? { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' } : { Accept: 'application/json' },
      signal: controller.signal,
    })
    if (response.status === 404) return { models: [], supported: false, message: '该服务未提供 /models 接口，请手动填写模型名' }
    if (!response.ok) {
      const body = (await response.text()).slice(0, 300)
      throw new Error(`模型服务返回 ${response.status}：${body || response.statusText}`)
    }
    const payload = await response.json() as { data?: Array<{ id?: string }> }
    const models: ProviderModel[] = (payload.data || [])
      .map((item) => item.id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
      .map((id) => ({ id, label: id, supportsToolCalls: true }))
    return { models, supported: true }
  } finally {
    clearTimeout(timer)
  }
}

/** 已保存 profile 的健康探测（主进程定时/手动用）。 */
export async function probeProfile(profile: ProviderProfile, resolveKey: (id: string) => string | undefined): Promise<ProviderHealth> {
  const model = profile.activeModelId || profile.models[0]?.id || ''
  const started = Date.now()
  try {
    if (!model) throw new Error('尚未配置模型')
    await testProviderConnection({
      name: profile.name,
      kind: profile.kind,
      baseURL: profile.baseURL,
      model,
      apiKey: resolveKey(profile.id),
      temperature: profile.temperature,
      maxTokens: profile.maxTokens,
    })
    return { providerId: profile.id, ok: true, latencyMs: Date.now() - started, message: '可用', checkedAt: Date.now() }
  } catch (error) {
    return { providerId: profile.id, ok: false, latencyMs: Date.now() - started, message: error instanceof Error ? error.message : String(error), checkedAt: Date.now() }
  }
}
