/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { describe, expect, it, vi } from 'vitest'
import { listAsrModels, listVideoModels } from '../src/main/providers/model-catalog'

function jsonResponse(payload: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as Response
}

const nativeModels = {
  output: {
    total: 6,
    page_no: 1,
    page_size: 100,
    models: [
      { model: 'qwen-audio-3.1-asr-flash', name: 'Qwen Audio ASR Flash', capabilities: ['ASR'] },
      { model: 'qwen3-asr-flash', name: 'Qwen3 ASR Flash', capabilities: ['ASR'] },
      { model: 'fun-asr', name: 'Fun ASR', capabilities: ['ASR'] },
      { model: 'wan2.7-t2v', name: 'Wan 2.7 T2V', capabilities: ['VG'] },
      { model: 'wan2.7-i2v', name: 'Wan 2.7 I2V', capabilities: ['VG'] },
      { model: 'qwen4-max', name: 'Qwen4 Max', capabilities: ['Text Generation'] },
    ],
  },
}

describe('模型清单拉取', () => {
  it('百炼 ASR 只返回当前转写适配器支持的模型，并保留手动输入兜底', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(nativeModels))
    const result = await listAsrModels({
      kind: 'dashscope',
      baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      apiKey: 'key',
    }, fetchMock)
    expect(result.source).toBe('remote')
    expect(result.models.map((item) => item.id)).toEqual([
      'qwen-audio-3.1-asr-flash',
      'qwen3-asr-flash',
    ])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/v1/models')
  })

  it('百炼视频只返回 t2v 模型，排除 i2v 等当前表单不支持的能力', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(nativeModels))
    const result = await listVideoModels({
      kind: 'dashscope-wan',
      baseURL: 'https://dashscope.aliyuncs.com',
      apiKey: 'key',
    }, fetchMock)
    expect(result.source).toBe('remote')
    expect(result.models.map((item) => item.id)).toEqual(['wan2.7-t2v'])
  })

  it('接口失败时返回内置推荐而不是中断配置流程', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('network down')
    })
    const result = await listVideoModels({
      kind: 'dashscope-wan',
      baseURL: 'https://dashscope.example.com',
      apiKey: 'offline-key',
    }, fetchMock)
    expect(result.source).toBe('builtin')
    expect(result.models).toContainEqual({ id: 'wan2.7-t2v' })
    expect(result.message).toContain('network down')
  })

  it('OpenAI 兼容 ASR 服务从 /models 中筛选语音相关模型', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({
      data: [
        { id: 'gpt-4o' },
        { id: 'whisper-large-v3' },
        { id: 'local-asr' },
      ],
    }))
    const result = await listAsrModels({
      kind: 'openai-compatible',
      baseURL: 'https://gateway.example.com/v1',
      apiKey: 'key',
    }, fetchMock)
    expect(result.models.map((item) => item.id)).toEqual(['whisper-large-v3', 'local-asr'])
    expect(result.source).toBe('remote')
  })
})
