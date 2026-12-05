/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { VideoGenerateInput } from '../../../shared/video-types'
import { readVideoJson, videoFetch, videoResponseError } from '../http'
import type { VideoAdapter, VideoProviderState } from './types'

interface CreateResponse {
  output?: { task_id?: string; task_status?: string }
  code?: string
  message?: string
  request_id?: string
}

interface PollResponse {
  output?: {
    task_id?: string
    task_status?: string
    video_url?: string
    code?: string
    message?: string
  }
  code?: string
  message?: string
}

function rootOf(baseURL: string): string {
  const base = baseURL.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(base)) throw new Error('通义万相服务地址需以 http:// 或 https:// 开头')
  return base.replace(/\/api\/v1$/i, '')
}

function statusOf(value: string | undefined): VideoProviderState {
  switch ((value || '').toUpperCase()) {
    case 'PENDING': return 'queued'
    case 'RUNNING': return 'running'
    case 'SUCCEEDED': return 'succeeded'
    case 'CANCELED': return 'cancelled'
    case 'FAILED':
    case 'UNKNOWN':
    default: return 'failed'
  }
}

function normalizeResolution(value: VideoGenerateInput['resolution']): '720P' | '1080P' {
  return value === '1080P' ? '1080P' : '720P'
}

function normalizeDuration(value: number): number {
  return Math.max(2, Math.min(15, Math.round(Number(value) || 5)))
}

/**
 * 通义万相 2.7 文生视频（百炼原生异步接口）。
 * 创建：POST /api/v1/services/aigc/video-generation/video-synthesis
 * 查询：GET  /api/v1/tasks/{task_id}
 */
export const dashscopeWanAdapter: VideoAdapter = {
  async submit(profile, apiKey, input, fetcher) {
    const endpoint = `${rootOf(profile.baseURL)}/api/v1/services/aigc/video-generation/video-synthesis`
    const body: Record<string, unknown> = {
      model: profile.model,
      input: {
        prompt: input.prompt.trim(),
        ...(input.negativePrompt?.trim() ? { negative_prompt: input.negativePrompt.trim() } : {}),
      },
      parameters: {
        resolution: normalizeResolution(input.resolution),
        ratio: input.ratio,
        duration: normalizeDuration(input.durationSeconds),
        prompt_extend: true,
        watermark: input.watermark,
      },
    }
    const response = await videoFetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'X-DashScope-Async': 'enable',
      },
      body: JSON.stringify(body),
    }, profile.timeoutSeconds * 1000, fetcher)
    if (!response.ok) throw await videoResponseError(response)
    const payload = await readVideoJson<CreateResponse>(response)
    if (payload.code && payload.message) throw new Error(`通义万相：${payload.message}`)
    const taskId = payload.output?.task_id
    if (!taskId) throw new Error('通义万相未返回任务 ID，请稍后重试')
    return taskId
  },

  async poll(profile, apiKey, taskId, fetcher) {
    const endpoint = `${rootOf(profile.baseURL)}/api/v1/tasks/${encodeURIComponent(taskId)}`
    const response = await videoFetch(endpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
    }, profile.timeoutSeconds * 1000, fetcher)
    if (!response.ok) throw await videoResponseError(response)
    const payload = await readVideoJson<PollResponse>(response)
    if (payload.code && payload.message && !payload.output) throw new Error(`通义万相：${payload.message}`)
    const output = payload.output
    if (!output) throw new Error('通义万相返回了空任务状态')
    const status = statusOf(output.task_status)
    if (status === 'succeeded') {
      if (!output.video_url) return { status: 'failed', message: '任务已完成但未返回视频地址' }
      return { status, videoUrl: output.video_url }
    }
    if (status === 'failed') {
      const reason = output.message || output.code
        || (output.task_status === 'UNKNOWN' ? '任务不存在或已超过 24 小时有效期' : '视频生成失败')
      return { status, message: reason }
    }
    return { status }
  },

  async probe(profile, apiKey, fetcher) {
    const endpoint = `${rootOf(profile.baseURL)}/api/v1/tasks/00000000-0000-0000-0000-000000000000`
    const response = await videoFetch(endpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
    }, profile.timeoutSeconds * 1000, fetcher)
    // 401/403 才是鉴权问题；任务不存在（404 / UNKNOWN）说明 Key 已被接受。
    if (response.status === 401 || response.status === 403) throw await videoResponseError(response)
  },
}
