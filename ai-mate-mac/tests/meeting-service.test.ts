/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildSilenceWav } from '../src/main/asr/audio'
import { MeetingStore } from '../src/main/meeting/meeting-store'
import { MeetingService, friendlyMeetingFailure } from '../src/main/meeting/meeting-service'
import type { AsrTranscript } from '../src/shared/asr-types'

let root: string

function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

async function waitFor(service: MeetingService, id: number): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const status = service.detail(id).meeting.taskStatus
    if (status === 'completed' || status === 'failed' || status === 'asr_failed') return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error('会议处理超时')
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aimate-meeting-service-'))
})

afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

const transcript: AsrTranscript = {
  text: '今天评审发布计划',
  segments: [{ speakerLabel: '发言人1', startMs: 0, endMs: 1000, content: '今天评审发布计划' }],
  durationSeconds: 1,
  speakerCount: 1,
  provider: '测试 ASR',
  model: 'test',
}

function minutesPatch(style: string) {
  return { summary: `${style}摘要`, viewpoints: '观点', decisions: '决议', todos: '待办', openIssues: '无' }
}

describe('MeetingService 处理流水线', () => {
  it('上传后依次执行 ASR 与双风格纪要生成并落为 completed', async () => {
    const store = new MeetingStore(root)
    const transcribe = vi.fn(async () => transcript)
    const complete = vi.fn(async () => ({
      content: JSON.stringify(minutesPatch('formal')),
      toolCalls: [],
    }))
    const modelFactory = vi.fn(() => ({
      complete,
      currentSettings: () => ({ name: '百炼', model: 'qwen-plus' }),
    }))
    const service = new MeetingService({
      store,
      asr: { transcribe } as never,
      modelFactory: modelFactory as never,
    })
    const record = service.upload({
      sourceType: 'mic',
      fileName: 'meeting.wav',
      data: new Uint8Array(buildSilenceWav(1)),
    })
    await waitFor(service, record.id)
    const detail = service.detail(record.id)
    expect(detail.meeting.taskStatus).toBe('completed')
    expect(detail.segments).toHaveLength(1)
    expect(detail.minutes.map((item) => item.style).sort()).toEqual(['concise', 'formal'])
    expect(transcribe).toHaveBeenCalledTimes(1)
    expect(complete).toHaveBeenCalledTimes(2)
    expect(detail.meeting.asrProvider).toContain('测试 ASR')
  })

  it('ASR 失败时标记 asr_failed，重试后可成功', async () => {
    const store = new MeetingStore(root)
    const transcribe = vi.fn()
      .mockRejectedValueOnce(new Error('ASR 服务不可用'))
      .mockResolvedValueOnce(transcript)
    const complete = vi.fn(async () => ({
      content: JSON.stringify(minutesPatch('formal')),
      toolCalls: [],
    }))
    const service = new MeetingService({
      store,
      asr: { transcribe } as never,
      modelFactory: (() => ({
        complete,
        currentSettings: () => ({ name: '百炼', model: 'qwen-plus' }),
      })) as never,
    })
    const record = service.upload({
      sourceType: 'upload',
      fileName: 'meeting.wav',
      data: new Uint8Array(buildSilenceWav(1)),
    })
    await waitFor(service, record.id)
    expect(service.detail(record.id).meeting.taskStatus).toBe('asr_failed')
    expect(service.detail(record.id).meeting.errorMessage).toContain('ASR 服务不可用')

    service.retry(record.id)
    await waitFor(service, record.id)
    expect(service.detail(record.id).meeting.taskStatus).toBe('completed')
    expect(transcribe).toHaveBeenCalledTimes(2)
  })

  it('转写成功但模型不可用时标记 failed，保留文稿并支持重试', async () => {
    const store = new MeetingStore(root)
    let modelReady = false
    const complete = vi.fn(async () => ({
      content: JSON.stringify(minutesPatch('formal')),
      toolCalls: [],
    }))
    const service = new MeetingService({
      store,
      asr: { transcribe: vi.fn(async () => transcript) } as never,
      modelFactory: (() => {
        if (!modelReady) throw new Error('尚未配置模型服务')
        return { complete, currentSettings: () => ({ name: '百炼', model: 'qwen-plus' }) }
      }) as never,
    })
    const record = service.upload({
      sourceType: 'mic',
      fileName: 'meeting.wav',
      data: new Uint8Array(buildSilenceWav(1)),
    })
    await waitFor(service, record.id)
    let detail = service.detail(record.id)
    expect(detail.meeting.taskStatus).toBe('failed')
    expect(detail.segments).toHaveLength(1)
    expect(detail.meeting.errorMessage).toContain('模型')

    modelReady = true
    service.retry(record.id)
    await waitFor(service, record.id)
    detail = service.detail(record.id)
    expect(detail.meeting.taskStatus).toBe('completed')
    // 已有文稿时重试不再重复调用 ASR。
    expect(detail.minutes).toHaveLength(2)
  })

  it('重启恢复：中断在处理中的任务重新入队', async () => {
    const store = new MeetingStore(root)
    const audio = buildSilenceWav(1)
    const record = store.create({
      title: '中断会议',
      sourceType: 'mic',
      fileName: 'a.wav',
      mimeType: 'audio/wav',
      audioSize: audio.byteLength,
      durationSeconds: 1,
      audio,
    })
    store.setStatus(record.id, 'asr_running')
    const service = new MeetingService({
      store,
      asr: { transcribe: vi.fn(async () => transcript) } as never,
      modelFactory: (() => ({
        complete: vi.fn(async () => ({ content: JSON.stringify(minutesPatch('formal')), toolCalls: [] })),
        currentSettings: () => ({ name: '百炼', model: 'qwen-plus' }),
      })) as never,
    })
    service.resumePending()
    await flush()
    await waitFor(service, record.id)
    expect(service.detail(record.id).meeting.taskStatus).toBe('completed')
  })

  it('实时转写把 ASR 结果收敛为纯文本', async () => {
    const service = new MeetingService({
      store: new MeetingStore(root),
      asr: { transcribe: vi.fn(async () => transcript) } as never,
      modelFactory: vi.fn(),
    })
    await expect(service.liveTranscribe(new Uint8Array(buildSilenceWav(0.6)))).resolves.toBe('今天评审发布计划')
  })

  it('模型返回 401 时给出可照做的鉴权提示，而不是原始 JSON', async () => {
    const store = new MeetingStore(root)
    const raw = '模型服务返回 401：{"error":{"message":"Incorrect API key provided","code":"invalid_api_key"}}'
    const service = new MeetingService({
      store,
      asr: { transcribe: vi.fn(async () => transcript) } as never,
      modelFactory: (() => ({
        complete: vi.fn(async () => { throw new Error(raw) }),
        currentSettings: () => ({ name: '百炼', model: 'qwen-plus' }),
      })) as never,
    })
    const record = service.upload({
      sourceType: 'mic',
      fileName: 'meeting.wav',
      data: new Uint8Array(buildSilenceWav(1)),
    })
    await waitFor(service, record.id)
    const detail = service.detail(record.id)
    expect(detail.meeting.taskStatus).toBe('failed')
    expect(detail.meeting.errorMessage).toContain('「设置 → 模型服务」')
    expect(detail.meeting.errorMessage).not.toContain('invalid_api_key')
  })

  it('ASR 返回 401 时提示更新语音识别凭证', async () => {
    const store = new MeetingStore(root)
    const service = new MeetingService({
      store,
      asr: { transcribe: vi.fn(async () => { throw new Error('语音识别服务返回 401（鉴权失败，请检查 API Key / AppID / Secret）') }) } as never,
      modelFactory: vi.fn(),
    })
    const record = service.upload({
      sourceType: 'mic',
      fileName: 'meeting.wav',
      data: new Uint8Array(buildSilenceWav(1)),
    })
    await waitFor(service, record.id)
    const detail = service.detail(record.id)
    expect(detail.meeting.taskStatus).toBe('asr_failed')
    expect(detail.meeting.errorMessage).toContain('「设置 → 语音识别」')
  })
})

describe('friendlyMeetingFailure', () => {
  it('按是否有转写结果区分模型与 ASR 鉴权提示', () => {
    expect(friendlyMeetingFailure('模型服务返回 403：forbidden', true)).toContain('模型服务')
    expect(friendlyMeetingFailure('模型服务返回 401：Unauthorized', false)).toContain('语音识别')
  })

  it('把超时与网络错误收敛为简短提示', () => {
    expect(friendlyMeetingFailure('语音识别请求超时，请检查网络或调大超时时间', false)).toBe('请求超时，请检查网络或代理设置后点击「重试处理」。')
    expect(friendlyMeetingFailure('fetch failed', true)).toContain('无法连接服务')
  })

  it('未知错误原样保留，方便排查', () => {
    expect(friendlyMeetingFailure('转写内容为空', true)).toBe('转写内容为空')
  })
})
