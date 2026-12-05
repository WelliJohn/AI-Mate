/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import {
  videoLimits,
  videoTemplateFor,
  videoTaskActive,
  type VideoGenerateInput,
  type VideoProviderDraft,
  type VideoProviderKind,
  type VideoProviderProfile,
  type VideoRecord,
  type VideoTestResult,
} from '../../shared/video-types'
import { dashscopeWanAdapter } from './adapters/dashscope-wan'
import { volcengineSeedanceAdapter } from './adapters/volcengine-seedance'
import type { VideoAdapter } from './adapters/types'
import { VideoProviderStore } from './video-provider-store'
import { VideoStore } from './video-store'

function adapterFor(kind: VideoProviderKind): VideoAdapter {
  switch (kind) {
    case 'dashscope-wan': return dashscopeWanAdapter
    case 'volcengine-seedance': return volcengineSeedanceAdapter
  }
}

export interface VideoServiceDeps {
  store: VideoStore
  providers: VideoProviderStore
  fetcher?: typeof fetch
  logger?: { warn: (message: string, error?: unknown) => void }
  /** 轮询间隔，测试可调小。 */
  pollIntervalMs?: number
  /** 单个任务最长等待时间。 */
  maxWaitMs?: number
}

const MAX_PROMPT = 5000
const MAX_VIDEO_BYTES = 1024 * 1024 * 1024

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 文生视频服务：提交异步任务 → 轮询厂商状态 → 下载结果到本地。
 * 任务在后台串行推进，渲染层按状态轮询；应用重启后从本地文件恢复。
 */
export class VideoService {
  private readonly fetcher: typeof fetch
  private readonly pollIntervalMs: number
  private readonly maxWaitMs: number
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>()
  private readonly startedAt = new Map<number, number>()
  private readonly pollErrors = new Map<number, number>()
  private readonly polling = new Set<number>()

  constructor(private readonly deps: VideoServiceDeps) {
    this.fetcher = deps.fetcher || fetch
    this.pollIntervalMs = Math.max(50, deps.pollIntervalMs ?? 10000)
    this.maxWaitMs = Math.max(1000, deps.maxWaitMs ?? 20 * 60 * 1000)
  }

  list(): VideoRecord[] {
    return this.deps.store.list()
  }

  get(id: number): VideoRecord {
    const record = this.deps.store.get(id)
    if (!record) throw new Error('视频任务不存在或已删除')
    return record
  }

  /** 应用重启后继续处理上次被中断的任务。 */
  resumePending(): void {
    for (const record of this.deps.store.list()) {
      if (!videoTaskActive(record.status)) continue
      if (!record.providerTaskId) {
        this.deps.store.update(record.id, {
          status: 'failed',
          errorMessage: '任务提交状态已丢失，请重新生成',
        })
        continue
      }
      this.startedAt.set(record.id, Date.now())
      this.deps.store.update(record.id, { status: 'running' })
      this.schedule(record.id)
    }
  }

  async submit(input: VideoGenerateInput): Promise<VideoRecord> {
    const prompt = String(input?.prompt || '').trim()
    if (!prompt) throw new Error('请填写视频提示词')
    if (prompt.length > MAX_PROMPT) throw new Error(`提示词不能超过 ${MAX_PROMPT} 个字符`)

    const resolved = this.resolve(input.providerId)
    const profile = resolved.profile
    const limits = videoLimits(profile.kind, profile.model)
    const duration = Math.max(limits.minDuration, Math.min(limits.maxDuration, Math.round(Number(input.durationSeconds) || 5)))
    const resolution = limits.resolutions.includes(input.resolution) ? input.resolution : limits.resolutions[0]
    const ratio = ['16:9', '9:16', '1:1', '4:3', '3:4'].includes(input.ratio) ? input.ratio : '16:9'

    const record = this.deps.store.create({
      title: prompt.slice(0, 32),
      prompt,
      negativePrompt: String(input.negativePrompt || '').trim().slice(0, 500),
      providerId: profile.id,
      providerName: profile.name,
      providerKind: profile.kind,
      model: profile.model,
      ratio,
      resolution,
      durationSeconds: duration,
      generateAudio: input.generateAudio !== false,
      watermark: input.watermark === true,
      status: 'queued',
      errorMessage: null,
      providerTaskId: null,
      remoteUrl: null,
      fileName: null,
      fileSize: 0,
    })

    try {
      const taskId = await adapterFor(profile.kind).submit(profile, resolved.apiKey, {
        ...input,
        prompt,
        negativePrompt: String(input.negativePrompt || '').trim(),
        ratio,
        resolution,
        durationSeconds: duration,
      }, this.fetcher)
      this.startedAt.set(record.id, Date.now())
      this.pollErrors.delete(record.id)
      const updated = this.deps.store.update(record.id, {
        status: 'running',
        providerTaskId: taskId,
        errorMessage: null,
      })
      this.schedule(record.id)
      return updated
    } catch (error) {
      this.deps.store.update(record.id, { status: 'failed', errorMessage: messageOf(error) })
      throw error
    }
  }

  async retry(id: number): Promise<VideoRecord> {
    const record = this.get(id)
    if (videoTaskActive(record.status)) throw new Error('该视频正在生成中，请稍候')
    this.clearTimer(id)
    const input: VideoGenerateInput = {
      prompt: record.prompt,
      negativePrompt: record.negativePrompt,
      ratio: record.ratio,
      resolution: record.resolution,
      durationSeconds: record.durationSeconds,
      generateAudio: record.generateAudio,
      watermark: record.watermark,
      providerId: record.providerId,
    }
    this.deps.store.update(id, {
      status: 'queued',
      errorMessage: null,
      providerTaskId: null,
      remoteUrl: null,
      fileName: null,
      fileSize: 0,
    })
    return this.submitForRecord(id, input)
  }

  private async submitForRecord(id: number, input: VideoGenerateInput): Promise<VideoRecord> {
    this.get(id)
    const resolved = this.resolve(input.providerId)
    try {
      const taskId = await adapterFor(resolved.profile.kind).submit(resolved.profile, resolved.apiKey, input, this.fetcher)
      this.startedAt.set(id, Date.now())
      this.pollErrors.delete(id)
      const updated = this.deps.store.update(id, { status: 'running', providerTaskId: taskId, errorMessage: null })
      this.schedule(id)
      return updated
    } catch (error) {
      this.deps.store.update(id, { status: 'failed', errorMessage: messageOf(error) })
      throw error
    }
  }

  rename(id: number, title: string): VideoRecord {
    const value = String(title || '').trim()
    if (!value) throw new Error('视频标题不能为空')
    return this.deps.store.update(id, { title: value.slice(0, 200) })
  }

  remove(id: number): void {
    this.get(id)
    this.clearTimer(id)
    this.startedAt.delete(id)
    this.pollErrors.delete(id)
    this.deps.store.delete(id)
  }

  /** 本地视频路径，供「在访达中显示」与导出使用。 */
  filePath(id: number): string {
    const record = this.get(id)
    if (record.status !== 'succeeded' || !record.fileName) throw new Error('视频尚未生成完成')
    const file = this.deps.store.videoPath(id)
    if (!fs.existsSync(file)) throw new Error('视频文件不存在，可能已被移动或删除')
    return file
  }

  async test(input: VideoProviderDraft & { id?: string }): Promise<VideoTestResult> {
    const template = videoTemplateFor(input.kind)
    const storedKey = input.id ? this.deps.providers.resolveSecret(input.id) : ''
    const apiKey = input.apiKey?.trim() || storedKey
    if (!apiKey) throw new Error('请填写 API Key')
    const profile: VideoProviderProfile = {
      id: input.id || 'video-test',
      name: input.name?.trim() || template.name,
      kind: input.kind,
      baseURL: input.baseURL?.trim() || template.baseURL,
      model: input.model?.trim() || template.model,
      hasApiKey: true,
      enabled: true,
      timeoutSeconds: Math.max(30, Math.min(300, Number(input.timeoutSeconds) || 60)),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    const started = Date.now()
    await adapterFor(profile.kind).probe(profile, apiKey, this.fetcher)
    return {
      success: true,
      message: '鉴权与端点正常（未创建生成任务，不产生费用）',
      provider: profile.name,
      model: profile.model,
      latency: Date.now() - started,
    }
  }

  private resolve(providerId?: string): { profile: VideoProviderProfile; apiKey: string } {
    if (providerId) {
      const profile = this.deps.providers.get(providerId)
      if (!profile) throw new Error('视频生成服务不存在或已删除')
      if (!profile.enabled) throw new Error('该视频生成服务已停用')
      const apiKey = this.deps.providers.resolveSecret(profile.id)
      if (!apiKey) throw new Error('该视频生成服务未配置 API Key，请到设置中重新填写')
      return { profile, apiKey }
    }
    const resolved = this.deps.providers.resolveActive()
    if (!resolved) throw new Error('尚未配置视频生成服务，请先在「设置 → 文生视频」中添加并启用一个服务')
    if (!resolved.apiKey) throw new Error('当前视频生成服务未配置 API Key，请到设置中重新填写')
    return resolved
  }

  private schedule(id: number): void {
    if (this.timers.has(id)) return
    const timer = setTimeout(() => {
      this.timers.delete(id)
      void this.poll(id)
    }, this.pollIntervalMs)
    if (typeof timer === 'object' && typeof timer.unref === 'function') timer.unref()
    this.timers.set(id, timer)
  }

  private clearTimer(id: number): void {
    const timer = this.timers.get(id)
    if (timer) clearTimeout(timer)
    this.timers.delete(id)
  }

  private fail(id: number, message: string): void {
    this.clearTimer(id)
    this.startedAt.delete(id)
    this.pollErrors.delete(id)
    this.deps.store.update(id, { status: 'failed', errorMessage: message })
  }

  /** 单次轮询：成功则下载落盘，失败则记录错误；瞬时网络错误最多重试 5 次。 */
  async poll(id: number): Promise<void> {
    if (this.polling.has(id)) return
    const record = this.deps.store.get(id)
    if (!record || !videoTaskActive(record.status)) return
    this.polling.add(id)
    try {
      const started = this.startedAt.get(id) || Date.now()
      if (!this.startedAt.has(id)) this.startedAt.set(id, started)
      if (Date.now() - started > this.maxWaitMs) {
        this.fail(id, '视频生成超时，请稍后重试')
        return
      }
      if (!record.providerTaskId) {
        this.fail(id, '任务提交状态已丢失，请重新生成')
        return
      }
      const profile = this.deps.providers.get(record.providerId)
      if (!profile) {
        this.fail(id, '视频生成服务已删除，请重新配置后重试')
        return
      }
      const apiKey = this.deps.providers.resolveSecret(profile.id)
      if (!apiKey) {
        this.fail(id, '视频生成服务的 API Key 已失效，请到设置中重新填写')
        return
      }
      const result = await adapterFor(profile.kind).poll(profile, apiKey, record.providerTaskId, this.fetcher)
      this.pollErrors.delete(id)

      if (result.status === 'succeeded' && result.videoUrl) {
        this.deps.store.update(id, { status: 'downloading', remoteUrl: result.videoUrl, errorMessage: null })
        const data = await this.download(result.videoUrl)
        const saved = this.deps.store.saveVideo(id, data)
        this.deps.store.update(id, {
          status: 'succeeded',
          fileName: saved.fileName,
          fileSize: saved.fileSize,
          errorMessage: null,
        })
        this.clearTimer(id)
        this.startedAt.delete(id)
        return
      }
      if (result.status === 'failed') {
        this.fail(id, result.message || '视频生成失败')
        return
      }
      if (result.status === 'cancelled') {
        this.clearTimer(id)
        this.startedAt.delete(id)
        this.deps.store.update(id, { status: 'cancelled', errorMessage: null })
        return
      }
      this.deps.store.update(id, { status: result.status })
      this.schedule(id)
    } catch (error) {
      // 任务可能已在轮询期间被用户删除，此时不要再排下一次轮询。
      if (!this.deps.store.get(id)) {
        this.clearTimer(id)
        this.pollErrors.delete(id)
        return
      }
      const failures = (this.pollErrors.get(id) || 0) + 1
      this.pollErrors.set(id, failures)
      this.deps.logger?.warn(`[video] 轮询任务 ${id} 失败（第 ${failures} 次）`, error)
      if (failures >= 5) {
        this.fail(id, `查询视频任务失败：${messageOf(error)}`)
        return
      }
      this.schedule(id)
    } finally {
      this.polling.delete(id)
    }
  }

  private async download(url: string): Promise<Buffer> {
    const response = await this.fetcher(url, { method: 'GET' })
    if (!response.ok) throw new Error(`下载视频失败：HTTP ${response.status}`)
    const length = Number(response.headers.get('content-length') || 0)
    if (length > MAX_VIDEO_BYTES) throw new Error('视频文件超过 1GB，已停止下载')
    const data = Buffer.from(await response.arrayBuffer())
    if (data.byteLength > MAX_VIDEO_BYTES) throw new Error('视频文件超过 1GB，已停止下载')
    return data
  }
}
