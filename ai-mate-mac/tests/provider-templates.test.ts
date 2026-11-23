/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { describe, expect, it } from 'vitest'
import { PROVIDER_TEMPLATES, isKeylessAllowed, templateFor, type ProviderKind } from '../src/shared/provider-types'

/** 必须走 API Key 的云端厂商（本地 Ollama / 自定义端点除外）。 */
const CLOUD_KINDS: ProviderKind[] = [
  'dashscope',
  'volcengine',
  'deepseek',
  'tencent',
  'moonshot',
  'zhipu',
  'minimax',
  'qianfan',
  'huaweicloud',
  'xiaomi',
]

/** 本次新增的主流模型提供商：kind → 官方 OpenAI 兼容 Base URL。 */
const NEW_PROVIDERS: Partial<Record<ProviderKind, string>> = {
  tencent: 'https://tokenhub.tencentmaas.com/v1',
  moonshot: 'https://api.moonshot.cn/v1',
  zhipu: 'https://open.bigmodel.cn/api/paas/v4',
  minimax: 'https://api.minimaxi.com/v1',
  qianfan: 'https://qianfan.baidubce.com/v2',
  huaweicloud: 'https://api.modelarts-maas.com/openai/v1',
  xiaomi: 'https://api.xiaomimimo.com/v1',
}

describe('Provider 预置模板', () => {
  it('每个 ProviderKind 都有且只有一个模板', () => {
    const kinds = PROVIDER_TEMPLATES.map((template) => template.kind)
    expect(new Set(kinds).size).toBe(kinds.length)
    expect(kinds).toEqual(expect.arrayContaining(CLOUD_KINDS))
    expect(kinds).toEqual(expect.arrayContaining(Object.keys(NEW_PROVIDERS) as ProviderKind[]))
    for (const kind of kinds) expect(templateFor(kind).kind).toBe(kind)
  })

  it('云端厂商模板统一为 https 地址且强制要求 API Key', () => {
    for (const kind of CLOUD_KINDS) {
      const template = templateFor(kind)
      expect(template.baseURL, `${kind} baseURL`).toMatch(/^https:\/\//)
      expect(template.requiresApiKey, `${kind} requiresApiKey`).toBe(true)
      expect(template.docsUrl, `${kind} docsUrl`).toBeTruthy()
      expect(template.suggestedModels.length, `${kind} suggestedModels`).toBeGreaterThan(0)
      expect(isKeylessAllowed(template.kind, template.baseURL), `${kind} keyless`).toBe(false)
    }
  })

  it('新增厂商的地址与默认模型与官方文档一致', () => {
    for (const [kind, baseURL] of Object.entries(NEW_PROVIDERS)) {
      expect(templateFor(kind as ProviderKind).baseURL).toBe(baseURL)
    }
    const modelIds = (kind: ProviderKind) => templateFor(kind).suggestedModels.map((model) => model.id)
    expect(modelIds('tencent')).toContain('hy4')
    expect(modelIds('moonshot')).toContain('kimi-k3.1-pro')
    expect(modelIds('zhipu')).toContain('glm-5.3')
    expect(modelIds('minimax')).toContain('MiniMax-M3.1-Flash')
    expect(modelIds('qianfan')).toContain('ernie-5.1')
    expect(modelIds('huaweicloud')).toContain('openpangu-2.1-pro')
    expect(modelIds('xiaomi')).toContain('mimo-v2.6-pro')
  })

  it('每个模板内的模型 id 不重复，且都有界面展示名', () => {
    for (const template of PROVIDER_TEMPLATES) {
      const ids = template.suggestedModels.map((model) => model.id)
      expect(new Set(ids).size, `${template.kind} 模型 id 重复`).toBe(ids.length)
      for (const model of template.suggestedModels) expect(model.label, `${template.kind}/${model.id}`).toBeTruthy()
    }
  })

  it('本地 Ollama 与回环地址仍可免 Key', () => {
    expect(isKeylessAllowed('ollama', 'http://127.0.0.1:11434/v1')).toBe(true)
    expect(isKeylessAllowed('gateway', 'http://localhost:8080/v1')).toBe(true)
    expect(isKeylessAllowed('openai-compatible', 'https://example.com/v1')).toBe(false)
  })
})
