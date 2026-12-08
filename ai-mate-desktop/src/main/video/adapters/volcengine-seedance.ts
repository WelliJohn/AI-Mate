/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { readVideoJson, videoFetch, videoResponseError } from '../http'
import type { VideoAdapter, VideoProviderState } from './types'

interface CreateResponse {
  id?: string
  error?: { code?: string; message?: string }
}

interface PollResponse {
  id?: string
  status?: string
  content?: { video_url?: string; last_frame_url?: string }
  error?: { code?: string; message?: string }
}

function rootOf(baseURL: string): string {
  const base = baseURL.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(base)) throw new Error('火山方舟服务地址需以 http:// 或 https:// 开头')
  if (/\/api\/v3$/i.test(base)) return base
  if (/\/api$/i.test(base)) return `${base}/v3`
  return `${base}/api/v3`
}

function statusOf(value: string | undefined): VideoProviderState {
  switch ((value || '').toLowerCase()) {
    case 'queued': return 'queued'
    case 'running': return 'running'
    case 'succeeded': return 'succeeded'
    case 'cancelled': return 'cancelled'
    case 'failed':
    case 'expired':
    default: return 'failed'
  }
}

function isV25(model: string): boolean {
  return /2-5|2\.5/i.test(model)
}

function normalizeDuration(model: string, value: number): number {
  const max = isV25(model) ? 30 : 15
  return Math.max(4, Math.min(max, Math.round(Number(value) || 5)))
}

/**
 * 火山方舟 Seedance 文生视频。
 * 创建：POST /api/v3/contents/generations/tasks
 * 查询：GET  /api/v3/contents/generations/tasks/{id}
 */
export const volcengineSeedanceAdapter: VideoAdapter = {
  async submit(profile, apiKey, input, fetcher) {
    const endpoint = `${rootOf(profile.baseURL)}/contents/generations/tasks`
    const negative = input.negativePrompt?.trim()
    // Seedance 没有独立的 negative_prompt 字段，用自然语言追加，避免出现不希望的元素。
    const text = negative ? `${input.prompt.trim()}\n\n画面中避免出现：${negative}` : input.prompt.trim()
    const body: Record<string, unknown> = {
      model: profile.model,
      content: [{ type: 'text', text }],
      resolution: input.resolution.toLowerCase(),
      ratio: input.ratio,
      duration: normalizeDuration(profile.model, input.durationSeconds),
      generate_audio: input.generateAudio,
      watermark: input.watermark,
    }
    const response = await videoFetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    }, profile.timeoutSeconds * 1000, fetcher)
    if (!response.ok) throw await videoResponseError(response)
    const payload = await readVideoJson<CreateResponse>(response)
    if (payload.error?.message) throw new Error(`火山方舟：${payload.error.message}`)
    if (!payload.id) throw new Error('火山方舟未返回任务 ID，请稍后重试')
    return payload.id
  },

  async poll(profile, apiKey, taskId, fetcher) {
    const endpoint = `${rootOf(profile.baseURL)}/contents/generations/tasks/${encodeURIComponent(taskId)}`
    const response = await videoFetch(endpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
    }, profile.timeoutSeconds * 1000, fetcher)
    if (!response.ok) throw await videoResponseError(response)
    const payload = await readVideoJson<PollResponse>(response)
    if (payload.error?.message) throw new Error(`火山方舟：${payload.error.message}`)
    const status = statusOf(payload.status)
    if (status === 'succeeded') {
      if (!payload.content?.video_url) return { status: 'failed', message: '任务已完成但未返回视频地址' }
      return { status, videoUrl: payload.content.video_url }
    }
    if (status === 'failed') {
      return { status, message: payload.error?.message || (payload.status === 'expired' ? '任务已超时' : '视频生成失败') }
    }
    return { status }
  },

  async probe(profile, apiKey, fetcher) {
    const endpoint = `${rootOf(profile.baseURL)}/contents/generations/tasks/00000000-0000-0000-0000-000000000000`
    const response = await videoFetch(endpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
    }, profile.timeoutSeconds * 1000, fetcher)
    if (response.status === 401 || response.status === 403) throw await videoResponseError(response)
  },
}
