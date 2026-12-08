/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AsrProviderProfile } from '../src/shared/asr-types'
import { buildSilenceWav } from '../src/main/asr/audio'
import { transcribeDashScope } from '../src/main/asr/adapters/dashscope'
import { transcribeVolcengine } from '../src/main/asr/adapters/volcengine'
import { transcribeOpenAiCompatible } from '../src/main/asr/adapters/openai'
import { transcribeLocalHttp, probeLocalHttp } from '../src/main/asr/adapters/local-http'

function profile(overrides: Partial<AsrProviderProfile> = {}): AsrProviderProfile {
  return {
    id: 'p1',
    name: '测试 ASR',
    kind: 'dashscope',
    baseURL: 'https://asr.example.com/v1',
    model: 'test-model',
    language: 'zh',
    hasApiKey: true,
    hasApiSecret: false,
    enabled: true,
    timeoutSeconds: 30,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

const audio = buildSilenceWav(1)

describe('ASR 适配器请求构造', () => {
  beforeEach(() => vi.restoreAllMocks())

  it('通义千问：以 data URL 内联音频并携带 Bearer Key', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: '你好，这是测试。' } }],
    }), { status: 200 }))
    const result = await transcribeDashScope(profile(), { apiKey: 'sk-1' }, { audio, fileName: 'a.wav', mimeType: 'audio/wav' }, fetchMock)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe('https://asr.example.com/v1/chat/completions')
    expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer sk-1' })
    const body = JSON.parse(String((init as RequestInit).body))
    expect(body.model).toBe('test-model')
    expect(body.messages[0].content[0].input_audio.data).toMatch(/^data:audio\/wav;base64,/)
    expect(result.text).toBe('你好，这是测试。')
    expect(result.segments[0].speakerLabel).toBe('发言人1')
  })

  it('通义千问：HTTP 错误透传状态码与鉴权提示', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'invalid key' } }), { status: 401 }))
    await expect(transcribeDashScope(profile(), { apiKey: 'bad' }, { audio, fileName: 'a.wav', mimeType: 'audio/wav' }, fetchMock))
      .rejects.toThrow(/鉴权失败|invalid key/)
  })

  it('通义千问：错误模型名给出可操作的修正提示', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      error: { message: 'Unsupported model `qwen3-asr-typo` for OpenAI compatibility mode.' },
    }), { status: 404 }))
    await expect(transcribeDashScope(
      profile({ model: 'qwen3-asr-typo' }),
      { apiKey: 'sk-1' },
      { audio, fileName: 'a.wav', mimeType: 'audio/wav' },
      fetchMock,
    )).rejects.toThrow(/qwen-audio-3\.1-asr-flash|qwen3-asr-flash/)
  })

  it('通义千问：qwen-audio-3.1 自动走百炼原生接口并解析说话人（实际双层 output）', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      output: {
        output: {
          text: '你好。收到。',
          sentences: [
            { sentence_id: 1, begin_time: 0, end_time: 900, text: '你好。', speaker_id: 0 },
            { sentence_id: 2, begin_time: 900, end_time: 1800, text: '收到。', speaker_id: 1 },
          ],
        },
      },
      usage: { duration: 2 },
    }), { status: 200 }))
    const result = await transcribeDashScope(
      profile({ model: 'qwen-audio-3.1-asr-flash', baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1' }),
      { apiKey: 'sk-1' },
      { audio, fileName: 'a.wav', mimeType: 'audio/wav' },
      fetchMock,
    )
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe('https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation')
    expect((init as RequestInit).headers).toMatchObject({ 'X-DashScope-SSE': 'disable' })
    const body = JSON.parse(String((init as RequestInit).body))
    expect(body.model).toBe('qwen-audio-3.1-asr-flash')
    expect(body.input.messages[0].content[0].input_audio.data).toMatch(/^data:audio\/wav;base64,/)
    expect(body.parameters.speaker_diarization_enabled).toBe(true)
    expect(result.text).toBe('你好。收到。')
    expect(result.segments[0].speakerLabel).toBe('发言人1')
    expect(result.segments[1].speakerLabel).toBe('发言人2')
  })

  it('通义千问：兼容单层 output 的旧版原生响应', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      output: {
        text: '单层响应',
        sentence: { sentence_id: 1, begin_time: 0, end_time: 900, text: '单层响应', speaker_id: 0 },
      },
    }), { status: 200 }))
    const result = await transcribeDashScope(
      profile({ model: 'qwen-audio-3.1-asr-flash' }),
      { apiKey: 'sk-1' },
      { audio, fileName: 'a.wav', mimeType: 'audio/wav' },
      fetchMock,
    )
    expect(result.text).toBe('单层响应')
    expect(result.segments).toHaveLength(1)
  })

  it('火山引擎：极速版请求头与 base64 音频体正确', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      result: {
        text: '火山转写文本',
        utterances: [{ text: '火山转写文本', start_time: 0, end_time: 900, speaker_id: 2 }],
      },
    }), { status: 200, headers: { 'x-api-status-code': '20000000' } }))
    const result = await transcribeVolcengine(
      profile({ kind: 'volcengine', appId: 'app-1', baseURL: 'https://openspeech.bytedance.com' }),
      { apiKey: 'token-1' },
      { audio, fileName: 'a.wav', mimeType: 'audio/wav' },
      fetchMock,
    )
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toContain('/api/v3/auc/bigmodel/recognize/flash')
    const headers = (init as RequestInit).headers as Record<string, string>
    expect(headers['X-Api-App-Key']).toBe('app-1')
    expect(headers['X-Api-Access-Key']).toBe('token-1')
    expect(headers['X-Api-Resource-Id']).toBe('volc.bigasr.auc_turbo')
    const body = JSON.parse(String((init as RequestInit).body))
    expect(body.audio.format).toBe('wav')
    expect(body.audio.data).toMatch(/^[A-Za-z0-9+/=]+$/)
    expect(result.segments[0].speakerLabel).toBe('发言人2')
  })

  it('OpenAI 兼容：verbose_json 失败时降级 json', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('verbose not supported', { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ text: '降级后的文本' }), { status: 200 }))
    const result = await transcribeOpenAiCompatible(profile({ kind: 'openai-compatible' }), { apiKey: 'k' }, { audio, fileName: 'a.wav', mimeType: 'audio/wav' }, fetchMock)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const secondBody = fetchMock.mock.calls[1][1].body as FormData
    expect(secondBody.get('response_format')).toBe('json')
    expect(result.text).toBe('降级后的文本')
  })

  it('本地 HTTP：走 /transcribe 表单并保留服务端分段', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      engine: 'sherpa',
      text: '本地离线转写',
      durationSeconds: 1,
      segments: [{ speakerLabel: '发言人1', startMs: 0, endMs: 500, content: '本地离线转写' }],
    }), { status: 200 }))
    const result = await transcribeLocalHttp(
      profile({ kind: 'local-http', baseURL: 'http://127.0.0.1:8000', name: '本地 ASR' }),
      {},
      { audio, fileName: 'a.wav', mimeType: 'audio/wav' },
      fetchMock,
    )
    expect(String(fetchMock.mock.calls[0][0])).toBe('http://127.0.0.1:8000/transcribe')
    expect(result.provider).toContain('sherpa')
    expect(result.segments).toHaveLength(1)
    const probe = vi.fn(async () => new Response('ok', { status: 200 }))
    await expect(probeLocalHttp(profile({ kind: 'local-http', baseURL: 'http://127.0.0.1:8000' }), probe)).resolves.toBeUndefined()
  })

  it('本地回环地址允许无 Key 调用 OpenAI 兼容接口', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ text: '本机服务' }), { status: 200 }))
    const result = await transcribeOpenAiCompatible(
      profile({ kind: 'openai-compatible', baseURL: 'http://127.0.0.1:9000/v1' }),
      {},
      { audio, fileName: 'a.wav', mimeType: 'audio/wav' },
      fetchMock,
    )
    expect(result.text).toBe('本机服务')
  })
})
