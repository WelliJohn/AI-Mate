/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { AsrProviderKind, AsrProviderProfile, AsrTranscript } from '../../shared/asr-types'

export interface AsrSecret {
  apiKey?: string
  apiSecret?: string
}

export interface AsrRunInput {
  /** 已归一化的 WAV 字节。 */
  audio: Buffer
  fileName: string
  mimeType: string
  signal?: AbortSignal
}

export interface AsrAdapter {
  transcribe(profile: AsrProviderProfile, secret: AsrSecret, input: AsrRunInput): Promise<AsrTranscript>
}

export class AsrError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = 'AsrError'
  }
}

export function providerKind(value: unknown): AsrProviderKind {
  if (value === 'dashscope' || value === 'volcengine' || value === 'xfyun' || value === 'openai-compatible' || value === 'local-http') return value
  throw new Error('不支持的语音识别服务类型')
}

export function normalizeTranscript(input: {
  provider: string
  model: string
  durationSeconds: number
  segments?: Array<{ speakerLabel?: string; startMs?: number; endMs?: number; content?: string; text?: string }>
  text?: string
}): AsrTranscript {
  const duration = Math.max(0, Number(input.durationSeconds) || 0)
  const segments = (input.segments || [])
    .map((segment, index) => {
      const content = String(segment.content ?? segment.text ?? '').trim()
      const startMs = Math.max(0, Math.round(Number(segment.startMs) || 0))
      const endMs = Math.max(startMs, Math.round(Number(segment.endMs) || (index === (input.segments || []).length - 1 ? duration * 1000 : startMs)))
      return {
        speakerLabel: String(segment.speakerLabel || '发言人1').trim() || '发言人1',
        startMs,
        endMs,
        content,
      }
    })
    .filter((segment) => segment.content)
  const text = String(input.text || segments.map((segment) => segment.content).join('\n')).trim()
  if (!text) throw new AsrError('没有识别到有效语音，请确认录音音量或换一段更清晰的音频')
  if (!segments.length) {
    segments.push({ speakerLabel: '发言人1', startMs: 0, endMs: Math.round(duration * 1000), content: text })
  }
  const speakers = new Set(segments.map((segment) => segment.speakerLabel))
  return {
    text,
    segments,
    durationSeconds: Math.max(duration, Math.ceil((segments[segments.length - 1]?.endMs || 0) / 1000)),
    speakerCount: speakers.size,
    provider: input.provider,
    model: input.model,
  }
}

export function speakerLabel(value: unknown, fallback = 1): string {
  if (typeof value === 'number' && Number.isFinite(value)) return `发言人${Math.max(1, Math.round(value))}`
  const text = String(value ?? '').trim()
  if (!text) return `发言人${fallback}`
  if (/^\d+$/.test(text)) return `发言人${Math.max(1, Number(text))}`
  return text.startsWith('发言人') ? text : `发言人${fallback}`
}
