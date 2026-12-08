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
import { normalizeTranscript, speakerLabel, type AsrRunInput, type AsrSecret } from '../types'

interface OpenAiSegment {
  start?: number
  end?: number
  text?: string
  speaker?: string | number
}

interface OpenAiResponse {
  text?: string
  duration?: number
  segments?: OpenAiSegment[]
  speakers?: Array<{ speaker?: string | number; label?: string }>
}

const MAX_CHUNK_SECONDS = 600

/**
 * OpenAI 兼容 /audio/transcriptions。
 * 支持 verbose_json 的句级时间戳；不支持时自动降级为 json，整段作为一个分段。
 */
export async function transcribeOpenAiCompatible(
  profile: AsrProviderProfile,
  secret: AsrSecret,
  input: AsrRunInput,
  fetcher: typeof fetch = fetch,
): Promise<AsrTranscript> {
  if (!secret.apiKey && !/^(?:https?):\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(profile.baseURL)) {
    throw new Error('该语音识别服务需要 API Key')
  }
  const endpoint = joinEndpoint(profile.baseURL, '/audio/transcriptions')
  const chunks = chunkWav(input.audio, MAX_CHUNK_SECONDS, 16000)
  const allSegments: Array<{ speakerLabel: string; startMs: number; endMs: number; content: string }> = []
  const texts: string[] = []
  let totalDuration = 0

  for (const chunk of chunks) {
    const attempt = async (verbose: boolean): Promise<OpenAiResponse> => {
      const form = new FormData()
      form.append('file', new Blob([chunk.buffer as unknown as BlobPart], { type: 'audio/wav' }), 'meeting.wav')
      form.append('model', profile.model)
      if (profile.language && profile.language !== 'auto') form.append('language', profile.language)
      if (verbose) {
        form.append('response_format', 'verbose_json')
        form.append('timestamp_granularities[]', 'segment')
      } else {
        form.append('response_format', 'json')
      }
      const response = await asrFetch(endpoint, {
        method: 'POST',
        headers: secret.apiKey ? { Authorization: `Bearer ${secret.apiKey}` } : {},
        body: form,
      }, profile.timeoutSeconds * 1000, fetcher)
      if (!response.ok) throw await responseError(response)
      return readJson<OpenAiResponse>(response)
    }

    let payload: OpenAiResponse
    try {
      payload = await attempt(true)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      // 部分服务只支持 json，遇到参数类 4xx 时降级重试。
      if (!/返回 (400|404|422)/.test(message)) throw error
      payload = await attempt(false)
    }

    const duration = Math.max(chunk.durationSeconds, Number(payload.duration) || 0)
    totalDuration += duration
    const localSegments = (payload.segments || [])
      .map((segment, index) => {
        const start = Math.max(0, Number(segment.start) || 0)
        const end = Math.max(start, Number(segment.end) || duration)
        return {
          speakerLabel: speakerLabel(segment.speaker, index + 1),
          startMs: Math.round((chunk.offsetSeconds + start) * 1000),
          endMs: Math.round((chunk.offsetSeconds + end) * 1000),
          content: String(segment.text || '').trim(),
          index,
        }
      })
      .filter((segment) => segment.content)
    allSegments.push(...localSegments)
    if (payload.text?.trim()) texts.push(payload.text.trim())
  }

  return normalizeTranscript({
    provider: profile.name,
    model: profile.model,
    durationSeconds: totalDuration,
    text: texts.join('\n'),
    segments: allSegments,
  })
}
