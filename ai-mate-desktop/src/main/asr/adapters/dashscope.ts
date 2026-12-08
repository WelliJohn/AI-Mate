/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { AsrProviderProfile, AsrTranscript } from '../../../shared/asr-types'
import { chunkWav } from '../audio'
import { asrFetch, joinEndpoint, readJson, responseError } from '../http'
import { normalizeTranscript, type AsrRunInput, type AsrSecret } from '../types'

interface DashScopeContentPart {
  text?: string
  type?: string
}

interface DashScopeResponse {
  choices?: Array<{ message?: { content?: string | DashScopeContentPart[] } }>
  output?: { text?: string; choices?: Array<{ message?: { content?: string | DashScopeContentPart[] } }> }
  error?: { message?: string }
  message?: string
  code?: string
}

interface NativeSentence {
  sentence_id?: number
  begin_time?: number
  end_time?: number | null
  text?: string
  speaker_id?: number | null
}

interface NativeOutput {
  text?: string
  sentence?: NativeSentence
  sentences?: NativeSentence[]
}

interface NativeResponse {
  /**
   * qwen-audio-3.x-asr-flash 实际返回 `output.output.{text,sentence,sentences}`，
   * 而部分文档/旧版本返回单层 `output.{text,sentence,sentences}`，两种都要兼容。
   */
  output?: NativeOutput & { output?: NativeOutput }
  usage?: { duration?: number }
  code?: string
  message?: string
}

function contentText(value: string | DashScopeContentPart[] | undefined): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map((part) => String(part.text || '')).join('')
  return ''
}

/** 单次请求上限 5 分钟；按 200 秒切段，保证 base64 后不超过 10MB 限制。 */
const MAX_CHUNK_SECONDS = 200

/**
 * qwen-audio-3.x-asr-flash 系列只提供百炼原生同步接口，OpenAI 兼容模式会返回
 * “Unsupported model ... for OpenAI compatibility mode”。按模型名路由到正确协议。
 */
export function usesNativeDashScope(model: string): boolean {
  return /^qwen-audio-3\.[01]-asr-flash/i.test(model.trim())
}

/**
 * 从用户配置的根地址推导百炼原生 API 根。
 * 兼容 `.../compatible-mode/v1`、`.../api/v1` 与纯域名三种写法。
 */
export function nativeDashScopeBase(baseURL: string): string {
  const base = baseURL.trim().replace(/\/+$/, '')
  if (/\/compatible-mode\/v1$/i.test(base)) return base.replace(/\/compatible-mode\/v1$/i, '/api/v1')
  if (/\/api\/v1$/i.test(base)) return base
  if (/^https?:\/\/[^/]+$/i.test(base)) return `${base}/api/v1`
  return base
}

function speakerLabelOf(value: number | null | undefined): string {
  if (typeof value === 'number' && Number.isFinite(value)) return `发言人${Math.max(1, Math.round(value) + 1)}`
  return '发言人1'
}

/** qwen-audio-3.x-asr-flash 原生同步接口：支持说话人分离与句级时间戳。 */
async function transcribeNative(
  profile: AsrProviderProfile,
  secret: AsrSecret,
  input: AsrRunInput,
  fetcher: typeof fetch,
): Promise<AsrTranscript> {
  const endpoint = `${nativeDashScopeBase(profile.baseURL)}/services/aigc/multimodal-generation/generation`
  const chunks = chunkWav(input.audio, MAX_CHUNK_SECONDS, 16000)
  const texts: string[] = []
  const segments: Array<{ speakerLabel: string; startMs: number; endMs: number; content: string }> = []
  let totalDuration = 0

  for (const chunk of chunks) {
    const dataUrl = `data:audio/wav;base64,${chunk.buffer.toString('base64')}`
    const parameters: Record<string, unknown> = {
      format: 'wav',
      sample_rate: '16000',
      speaker_diarization_enabled: true,
    }
    if (profile.language && profile.language !== 'auto') parameters.language_hints = [profile.language]
    const body = {
      model: profile.model,
      input: {
        messages: [{
          role: 'user',
          content: [{ type: 'input_audio', input_audio: { data: dataUrl } }],
        }],
      },
      parameters,
    }
    const response = await asrFetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret.apiKey}`,
        'X-DashScope-SSE': 'disable',
      },
      body: JSON.stringify(body),
    }, profile.timeoutSeconds * 1000, fetcher)
    if (!response.ok) throw await responseError(response)
    const payload = await readJson<NativeResponse>(response)
    if (payload.code && payload.message) throw new Error(`通义千问 ASR：${payload.message}`)

    const offsetMs = Math.round(chunk.offsetSeconds * 1000)
    const native = payload.output?.output ?? payload.output
    const sentences = native?.sentences?.length
      ? native.sentences
      : native?.sentence ? [native.sentence] : []
    const sentenceText = sentences.map((sentence) => String(sentence.text || '').trim()).filter(Boolean)
    const content = (native?.text || sentenceText.join('\n')).trim()

    if (sentences.length) {
      for (const sentence of sentences) {
        const text = String(sentence.text || '').trim()
        if (!text) continue
        const begin = Number(sentence.begin_time) || 0
        const end = Number(sentence.end_time) || begin
        segments.push({
          speakerLabel: speakerLabelOf(sentence.speaker_id),
          startMs: offsetMs + Math.max(0, begin),
          endMs: offsetMs + Math.max(begin, end),
          content: text,
        })
      }
    } else if (content) {
      segments.push({
        speakerLabel: '发言人1',
        startMs: offsetMs,
        endMs: offsetMs + Math.round(chunk.durationSeconds * 1000),
        content,
      })
    }
    if (content) texts.push(content)
    totalDuration += chunk.durationSeconds
  }

  return normalizeTranscript({
    provider: profile.name,
    model: profile.model,
    durationSeconds: totalDuration,
    text: texts.join('\n'),
    segments,
  })
}

/** qwen3-asr-flash 的 OpenAI 兼容 Chat 接口；音频以 Data URL 内联。 */
async function transcribeOpenAiCompatible(
  profile: AsrProviderProfile,
  secret: AsrSecret,
  input: AsrRunInput,
  fetcher: typeof fetch,
): Promise<AsrTranscript> {
  const endpoint = joinEndpoint(profile.baseURL, '/chat/completions')
  const chunks = chunkWav(input.audio, MAX_CHUNK_SECONDS, 16000)
  const texts: string[] = []
  const segments: Array<{ speakerLabel: string; startMs: number; endMs: number; content: string }> = []
  let totalDuration = 0

  for (const chunk of chunks) {
    const dataUrl = `data:audio/wav;base64,${chunk.buffer.toString('base64')}`
    const body: Record<string, unknown> = {
      model: profile.model,
      messages: [{
        role: 'user',
        content: [{ type: 'input_audio', input_audio: { data: dataUrl } }],
      }],
      stream: false,
    }
    if (profile.language && profile.language !== 'auto') body.asr_options = { language: profile.language, enable_itn: true }
    const response = await asrFetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret.apiKey}`,
      },
      body: JSON.stringify(body),
    }, profile.timeoutSeconds * 1000, fetcher)
    if (!response.ok) throw await responseError(response)
    const payload = await readJson<DashScopeResponse>(response)
    if (payload.error?.message) throw new Error(`通义千问 ASR：${payload.error.message}`)
    if (payload.code && payload.message) throw new Error(`通义千问 ASR：${payload.message}`)
    const text = contentText(payload.choices?.[0]?.message?.content)
      || contentText(payload.output?.choices?.[0]?.message?.content)
      || String(payload.output?.text || '')
    const content = text.trim()
    if (content) {
      texts.push(content)
      segments.push({
        speakerLabel: '发言人1',
        startMs: Math.round(chunk.offsetSeconds * 1000),
        endMs: Math.round((chunk.offsetSeconds + chunk.durationSeconds) * 1000),
        content,
      })
    }
    totalDuration += chunk.durationSeconds
  }

  return normalizeTranscript({
    provider: profile.name,
    model: profile.model,
    durationSeconds: totalDuration,
    text: texts.join('\n'),
    segments,
  })
}

/**
 * 通义千问 ASR 入口：按模型名选择协议。
 * - qwen-audio-3.1-asr-flash / qwen-audio-3.0-asr-flash → 百炼原生同步接口
 * - qwen3-asr-flash 及其他兼容模型 → OpenAI 兼容 Chat 接口
 */
export async function transcribeDashScope(
  profile: AsrProviderProfile,
  secret: AsrSecret,
  input: AsrRunInput,
  fetcher: typeof fetch = fetch,
): Promise<AsrTranscript> {
  if (!secret.apiKey) throw new Error('通义千问 ASR 需要 API Key')
  return usesNativeDashScope(profile.model)
    ? transcribeNative(profile, secret, input, fetcher)
    : transcribeOpenAiCompatible(profile, secret, input, fetcher)
}
