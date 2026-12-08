/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { ModelTestResult, ProviderSettings } from '../../shared/types'
import { ModelClient } from '../agent/model'
import { redactSensitive } from './security'

function diagnose(message: string): string {
  if (/401|403|unauthorized|invalid[^\n]{0,24}(?:api.?key|access[_ -]?token|token|client[_ -]?secret)|(?:expired|revoked|missing|incorrect|bad)[^\n]{0,24}(?:api.?key|access[_ -]?token|token|client[_ -]?secret)/i.test(message)) return `鉴权失败，请检查 API Key 是否正确，以及账号是否已开通对应模型。${message}`
  if (/404|not.?found|model.{0,30}(not|does not exist)|接入点不存在/i.test(message)) return `模型或服务地址未找到，请检查 Base URL、模型 ID 或 ep-xxx 推理接入点。${message}`
  if (/429|rate.?limit|quota|额度|限流/i.test(message)) return `模型服务限流或额度不足，请检查账号额度与限流配置。${message}`
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|fetch failed|网络|timed out|timeout|超时/i.test(message)) return `无法连接模型服务，请检查网络、Base URL、证书和企业代理配置。${message}`
  return message
}

export async function testModelProvider(provider: ProviderSettings, apiKey?: string): Promise<ModelTestResult> {
  const startedAt = Date.now()
  const base = { provider: provider.name || '自定义模型服务', model: provider.model || '未配置', latency: 0 }
  try {
    const client = new ModelClient({ ...provider, temperature: 0, maxTokens: Math.min(Math.max(provider.maxTokens || 64, 16), 64) }, apiKey)
    const result = await client.complete([
      { role: 'system', content: '你是连接测试助手，只需按用户要求给出简短响应。' },
      { role: 'user', content: '请仅回复：联调成功' },
    ], [], undefined, false, 20000)
    if (!result.content.trim()) throw new Error('模型服务返回了空内容，请检查模型是否支持 Chat Completions')
    return {
      ...base,
      success: true,
      message: '联调成功，模型服务已返回有效响应',
      response: result.content.trim().slice(0, 300),
      latency: Date.now() - startedAt,
    }
  } catch (error) {
    const original = error instanceof Error ? error.message : String(error)
    return {
      ...base,
      success: false,
      message: diagnose(String(redactSensitive(original))).slice(0, 1400),
      latency: Date.now() - startedAt,
    }
  }
}
