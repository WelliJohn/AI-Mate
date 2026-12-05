/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { randomUUID } from 'node:crypto'
import type { AsrProviderProfile, AsrTranscript } from '../../../shared/asr-types'
import { chunkWav } from '../audio'
import { asrFetch, joinEndpoint, readJson, responseError } from '../http'
import { normalizeTranscript, speakerLabel, type AsrRunInput, type AsrSecret } from '../types'

interface VolcUtterance {
  text?: string
  start_time?: number
  end_time?: number
  speaker?: string | number
  speaker_id?: string | number
  additions?: { speaker?: string | number; speaker_id?: string | number }
}

interface VolcResponse {
  result?: {
    text?: string
    utterances?: VolcUtterance[]
  }
  message?: string
  code?: string | number
}

const MAX_CHUNK_SECONDS = 1500
const SUCCESS_CODE = '20000000'

/**
 * 火山引擎豆包语音「录音文件识别极速版」。
 * 音频以 base64 放在 audio.data 中，无需先上传对象存储并生成公网 URL。
 */
export async function transcribeVolcengine(
  profile: AsrProviderProfile,
  secret: AsrSecret,
  input: AsrRunInput,
  fetcher: typeof fetch = fetch,
): Promise<AsrTranscript> {
  if (!profile.appId) throw new Error('火山引擎 ASR 需要 AppID')
  if (!secret.apiKey) throw new Error('火山引擎 ASR 需要 Access Token')
  const endpoint = joinEndpoint(profile.baseURL, '/api/v3/auc/bigmodel/recognize/flash')
  const resourceId = profile.resourceId || 'volc.bigasr.auc_turbo'
  const chunks = chunkWav(input.audio, MAX_CHUNK_SECONDS, 16000)
  const texts: string[] = []
  const segments: Array<{ speakerLabel: string; startMs: number; endMs: number; content: string }> = []
  let totalDuration = 0

  for (const chunk of chunks) {
    const response = await asrFetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Api-App-Key': profile.appId,
        'X-Api-Access-Key': secret.apiKey,
        'X-Api-Resource-Id': resourceId,
        'X-Api-Request-Id': randomUUID(),
        'X-Api-Sequence': '-1',
      },
      body: JSON.stringify({
        user: { uid: profile.appId || 'aimate' },
        audio: { data: chunk.buffer.toString('base64'), format: 'wav' },
        request: {
          model_name: profile.model || 'bigmodel',
          enable_itn: true,
          enable_punc: true,
          enable_speaker_info: true,
          show_utterances: true,
        },
      }),
    }, profile.timeoutSeconds * 1000, fetcher)

    const statusCode = response.headers.get('x-api-status-code') || ''
    if (!response.ok) throw await responseError(response)
    const payload = await readJson<VolcResponse>(response)
    if (statusCode && statusCode !== SUCCESS_CODE) {
      const detail = response.headers.get('x-api-message') || payload.message || payload.code || statusCode
      throw new Error(`火山引擎 ASR 失败（${statusCode}）：${detail}`)
    }
    if (payload.code && String(payload.code) !== SUCCESS_CODE && payload.message) {
      throw new Error(`火山引擎 ASR 失败：${payload.message}`)
    }

    const result = payload.result || {}
    const utterances = (result.utterances || [])
      .map((utterance, index) => {
        const startMs = Math.max(0, Number(utterance.start_time) || 0)
        const endMs = Math.max(startMs, Number(utterance.end_time) || 0)
        return {
          speakerLabel: speakerLabel(
            utterance.speaker_id ?? utterance.speaker ?? utterance.additions?.speaker_id ?? utterance.additions?.speaker,
            index + 1,
          ),
          startMs: Math.round(chunk.offsetSeconds * 1000 + startMs),
          endMs: Math.round(chunk.offsetSeconds * 1000 + endMs),
          content: String(utterance.text || '').trim(),
        }
      })
      .filter((utterance) => utterance.content)
    segments.push(...utterances)
    if (result.text?.trim()) texts.push(result.text.trim())
    else if (utterances.length) texts.push(utterances.map((utterance) => utterance.content).join('\n'))
    totalDuration += chunk.durationSeconds
  }

  return normalizeTranscript({
    provider: profile.name,
    model: profile.model || 'bigmodel',
    durationSeconds: totalDuration,
    text: texts.join('\n'),
    segments,
  })
}
