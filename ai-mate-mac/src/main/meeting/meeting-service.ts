/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { MeetingDetail, MeetingRecord, MeetingStyle } from '../../shared/types'
import type { AsrService } from '../asr/asr-service'
import { wavInfo } from '../asr/audio'
import type { ModelClient } from '../agent/model'
import type { MeetingStore } from './meeting-store'
import { summarizeMeeting, transcriptForPrompt } from './summarizer'

export interface MeetingServiceDeps {
  store: MeetingStore
  asr: AsrService
  modelFactory: () => ModelClient
  logger?: { warn: (message: string, error?: unknown) => void }
}

/**
 * 把上游的原始错误（尤其是整段 401 JSON）转成用户能直接照做的提示。
 * 会议流水线只有两个外部依赖，按是否已有转写结果即可区分该去改哪套凭证。
 */
export function friendlyMeetingFailure(message: string, hasTranscript: boolean): string {
  const authFailed = /(?:^|\D)(?:401|403)(?:\D|$)/.test(message)
    || /invalid_api_key|Incorrect API key|鉴权失败|Unauthorized|authentication/i.test(message)
  if (authFailed) {
    return hasTranscript
      ? '模型服务鉴权失败：API Key 无效或已过期。请到「设置 → 模型服务」更新 Key 并测试连接，然后点击「重试处理」。'
      : '语音识别服务鉴权失败：API Key / AppID / Secret 无效或已过期。请到「设置 → 语音识别」更新并测试连接，然后点击「重试处理」。'
  }
  if (/语音识别请求超时|模型请求已取消或超时|timed?\s?out|超时/i.test(message)) {
    return '请求超时，请检查网络或代理设置后点击「重试处理」。'
  }
  if (/无法连接|fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network error/i.test(message)) {
    return '无法连接服务，请检查网络、代理或服务地址后点击「重试处理」。'
  }
  return message
}

export interface UploadMeetingInput {
  title?: string
  sourceType: 'mic' | 'upload'
  fileName: string
  data: Uint8Array
}

/**
 * 会议处理流水线：音频 → ASR 转写 → 当前模型生成简洁/正式两版纪要。
 * 任务在后台串行执行，渲染层按状态轮询；重启后仍可从本地文件恢复。
 */
export class MeetingService {
  private queue: number[] = []
  private pumping = false
  private readonly controllers = new Map<number, AbortController>()

  constructor(private readonly deps: MeetingServiceDeps) {}

  list(keyword?: string): MeetingRecord[] {
    return this.deps.store.list(keyword)
  }

  /** 应用重启后继续处理上次被中断的任务。 */
  resumePending(): void {
    for (const meeting of this.deps.store.list()) {
      if (meeting.taskStatus === 'pending' || meeting.taskStatus === 'asr_running' || meeting.taskStatus === 'summarizing') {
        this.deps.store.setStatus(meeting.id, 'pending')
        this.enqueue(meeting.id)
      }
    }
  }

  detail(id: number): MeetingDetail {
    const detail = this.deps.store.get(id)
    if (!detail) throw new Error('会议不存在或已删除')
    return detail
  }

  upload(input: UploadMeetingInput): MeetingRecord {
    if (typeof input.fileName !== 'string' || !input.fileName.trim()) throw new Error('音频文件名无效')
    if (!(input.data instanceof Uint8Array) || input.data.byteLength === 0) throw new Error('音频数据为空')
    if (input.data.byteLength > 300 * 1024 * 1024) throw new Error('音频文件不能超过 300MB')
    const audio = Buffer.from(input.data)
    const info = wavInfo(audio)
    if (info.durationSeconds < 1) throw new Error('音频时长不足 1 秒，无法生成会议纪要')
    const now = new Date()
    const pad = (value: number) => String(value).padStart(2, '0')
    const fallbackTitle = input.sourceType === 'mic'
      ? `录音会议 ${now.getMonth() + 1}月${now.getDate()}日 ${pad(now.getHours())}:${pad(now.getMinutes())}`
      : input.fileName.replace(/\.[^.]+$/, '')
    const record = this.deps.store.create({
      title: input.title?.trim() || fallbackTitle,
      sourceType: input.sourceType,
      fileName: input.fileName,
      mimeType: 'audio/wav',
      audioSize: audio.byteLength,
      durationSeconds: info.durationSeconds,
      audio,
    })
    this.enqueue(record.id)
    return record
  }

  retry(id: number): MeetingRecord {
    const detail = this.detail(id)
    if (detail.meeting.taskStatus === 'pending' || detail.meeting.taskStatus === 'asr_running' || detail.meeting.taskStatus === 'summarizing') {
      throw new Error('该会议正在处理中，请稍候')
    }
    const record = this.deps.store.updateMeeting(id, { taskStatus: 'pending', errorMessage: null })
    this.enqueue(id)
    return record
  }

  rename(id: number, title: string): MeetingRecord {
    return this.deps.store.rename(id, title)
  }

  remove(id: number): void {
    this.controllers.get(id)?.abort(new Error('会议已删除'))
    this.controllers.delete(id)
    this.queue = this.queue.filter((item) => item !== id)
    this.deps.store.delete(id)
  }

  saveMinutes(id: number, style: MeetingStyle, patch: unknown): MeetingDetail {
    const value = patch as Record<string, unknown>
    const field = (key: string) => typeof value?.[key] === 'string' ? (value[key] as string).slice(0, 20000) : ''
    const normalized = {
      summary: field('summary'),
      viewpoints: field('viewpoints'),
      decisions: field('decisions'),
      todos: field('todos'),
      openIssues: field('openIssues'),
    }
    if (!normalized.summary && !normalized.viewpoints && !normalized.decisions && !normalized.todos && !normalized.openIssues) {
      throw new Error('会议纪要内容不能全部为空')
    }
    return this.deps.store.saveMinutes(id, style, normalized)
  }

  /** 录音停顿后的实时片段识别；不落库，失败时由渲染层提示。 */
  async liveTranscribe(data: Uint8Array): Promise<string> {
    if (!(data instanceof Uint8Array) || data.byteLength === 0) throw new Error('实时识别音频数据无效')
    if (data.byteLength > 30 * 1024 * 1024) throw new Error('实时识别片段过大')
    const transcript = await this.deps.asr.transcribe(Buffer.from(data), { fileName: 'live.wav', mimeType: 'audio/wav' })
    return transcript.text
  }

  private enqueue(id: number): void {
    if (!this.queue.includes(id)) this.queue.push(id)
    void this.pump()
  }

  private async pump(): Promise<void> {
    if (this.pumping) return
    this.pumping = true
    try {
      while (this.queue.length > 0) {
        const id = this.queue.shift()!
        try {
          await this.process(id)
        } catch (error) {
          this.deps.logger?.warn(`[meeting] 会议 ${id} 处理失败`, error)
        }
      }
    } finally {
      this.pumping = false
    }
  }

  private async process(id: number): Promise<void> {
    const initial = this.deps.store.get(id)
    if (!initial) return
    const controller = new AbortController()
    this.controllers.set(id, controller)
    try {
      if (initial.segments.length === 0) {
        this.deps.store.setStatus(id, 'asr_running')
        const audio = this.deps.store.audioBuffer(id)
        const transcript = await this.deps.asr.transcribe(audio, {
          fileName: initial.meeting.fileName || 'meeting.wav',
          mimeType: initial.meeting.mimeType || 'audio/wav',
          signal: controller.signal,
        })
        if (!this.deps.store.get(id)) return
        this.deps.store.replaceSegments(id, {
          segments: transcript.segments,
          provider: `${transcript.provider} · ${transcript.model}`,
          durationSeconds: transcript.durationSeconds,
          speakerCount: transcript.speakerCount,
        })
      }

      if (!this.deps.store.get(id)) return
      this.deps.store.setStatus(id, 'summarizing')
      const latest = this.deps.store.get(id)!
      const transcript = latest.segments.map((segment) => ({
        speakerLabel: segment.speakerLabel,
        startMs: segment.startMs,
        content: segment.content,
      }))
      let client: ModelClient
      try {
        client = this.deps.modelFactory()
      } catch (error) {
        throw new Error(`转写已完成，但无法生成会议纪要：${error instanceof Error ? error.message : String(error)}。配置模型服务后可点击「重试处理」。`)
      }
      const settings = client.currentSettings()
      const modelName = `${settings.name} · ${settings.model}`
      for (const style of ['formal', 'concise'] as MeetingStyle[]) {
        if (controller.signal.aborted) throw new Error('会议处理已取消')
        if (!this.deps.store.get(id)) return
        const patch = await summarizeMeeting(client, {
          title: latest.meeting.title,
          transcript: transcriptForPrompt(transcript),
          style,
          speakerCount: latest.meeting.speakerCount,
          durationSeconds: latest.meeting.durationSeconds,
        }, controller.signal)
        if (!this.deps.store.get(id)) return
        this.deps.store.upsertMinutes(id, style, patch, modelName)
      }
      this.deps.store.setStatus(id, 'completed')
    } catch (error) {
      if (!this.deps.store.get(id)) return
      const message = error instanceof Error ? error.message : String(error)
      const current = this.deps.store.get(id)
      const hasTranscript = Boolean(current && current.segments.length > 0)
      const status = hasTranscript ? 'failed' : 'asr_failed'
      this.deps.store.setStatus(id, status, friendlyMeetingFailure(message, hasTranscript))
    } finally {
      if (this.controllers.get(id) === controller) this.controllers.delete(id)
    }
  }
}
