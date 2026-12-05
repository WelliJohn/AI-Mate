/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { AsrProviderProfile, AsrTranscript } from '../../../shared/asr-types'
import { wavDurationSeconds } from '../audio'
import { asrFetch, joinEndpoint, readJson, responseError } from '../http'
import { normalizeTranscript, type AsrRunInput, type AsrSecret } from '../types'

interface LocalResponse {
  provider?: string
  engine?: string
  text?: string
  durationSeconds?: number
  speakerCount?: number
  segments?: Array<{
    speakerLabel?: string
    startMs?: number
    endMs?: number
    content?: string
    text?: string
  }>
}

/**
 * 自托管 HTTP ASR（deploy/asr/server.py 的 /transcribe 契约）。
 * 完全离线，可直接使用 sherpa-onnx / Paraformer / SenseVoice + 说话人分离。
 */
export async function transcribeLocalHttp(
  profile: AsrProviderProfile,
  _secret: AsrSecret,
  input: AsrRunInput,
  fetcher: typeof fetch = fetch,
): Promise<AsrTranscript> {
  const endpoint = joinEndpoint(profile.baseURL, '/transcribe')
  const form = new FormData()
  form.append('file', new Blob([input.audio as unknown as BlobPart], { type: 'audio/wav' }), input.fileName || 'meeting.wav')
  if (profile.language && profile.language !== 'auto') form.append('language', profile.language)
  const response = await asrFetch(endpoint, { method: 'POST', body: form }, profile.timeoutSeconds * 1000, fetcher)
  if (!response.ok) throw await responseError(response)
  const payload = await readJson<LocalResponse>(response)
  // deploy/asr/server.py 的 /transcribe 只返回 segments，顶层 text 缺省时由分段拼接。
  const text = payload.text || (payload.segments || []).map((segment) => segment.content || segment.text || '').join('\n')
  return normalizeTranscript({
    provider: payload.engine ? `${profile.name} · ${payload.engine}` : (payload.provider || profile.name),
    model: profile.model,
    durationSeconds: Number(payload.durationSeconds) || wavDurationSeconds(input.audio),
    text,
    segments: payload.segments,
  })
}

export async function probeLocalHttp(profile: AsrProviderProfile, fetcher: typeof fetch = fetch): Promise<void> {
  const endpoint = joinEndpoint(profile.baseURL, '/health')
  const response = await asrFetch(endpoint, { method: 'GET' }, Math.min(profile.timeoutSeconds * 1000, 15000), fetcher)
  if (!response.ok) throw await responseError(response)
}
