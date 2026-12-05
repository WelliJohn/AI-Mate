/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { AsrService } from '../src/main/asr/asr-service'
import type { AsrStore } from '../src/main/asr/asr-store'

// test() 未传 id 时不会访问注册表，用空对象即可隔离密钥箱依赖。
const service = new AsrService({} as AsrStore)

const draft = {
  name: '百炼 ASR',
  kind: 'dashscope' as const,
  baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  model: 'qwen-audio-3.1-asr-flash',
  language: 'zh',
  apiKey: 'sk-test',
}

afterEach(() => vi.unstubAllGlobals())

describe('AsrService 连接测试', () => {
  it('静音样本返回 ASR_RESPONSE_HAVE_NO_WORDS 时视为连接正常', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      code: 'CLIENT_ERROR',
      message: 'ASR_RESPONSE_HAVE_NO_WORDS',
    }), { status: 400 })))
    const result = await service.test(draft)
    expect(result.success).toBe(true)
    expect(result.message).toContain('静音')
  })

  it('鉴权失败仍然抛出错误', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      code: 'InvalidApiKey',
      message: 'Invalid API-key provided.',
    }), { status: 401 })))
    await expect(service.test(draft)).rejects.toThrow(/鉴权失败|401/)
  })
})
