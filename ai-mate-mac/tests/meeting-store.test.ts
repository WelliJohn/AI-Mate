/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildSilenceWav } from '../src/main/asr/audio'
import { MeetingStore } from '../src/main/meeting/meeting-store'
import type { AsrTranscript } from '../src/shared/asr-types'

let root: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aimate-meeting-'))
})

afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

function createStore(): MeetingStore {
  return new MeetingStore(root)
}

const transcript: AsrTranscript = {
  text: '你好\n开始评审',
  segments: [
    { speakerLabel: '发言人1', startMs: 0, endMs: 1200, content: '你好' },
    { speakerLabel: '发言人2', startMs: 1200, endMs: 2400, content: '开始评审' },
  ],
  durationSeconds: 2.4,
  speakerCount: 2,
  provider: '通义千问 ASR · qwen3-asr-flash',
  model: 'qwen3-asr-flash',
}

describe('MeetingStore 本地会议存储', () => {
  it('创建会议时音频写入 meetings/audio，列表按时间倒序', () => {
    const store = createStore()
    const audio = buildSilenceWav(1.2)
    const first = store.create({
      title: '第一次会议',
      sourceType: 'mic',
      fileName: 'a.wav',
      mimeType: 'audio/wav',
      audioSize: audio.byteLength,
      durationSeconds: 1.2,
      audio,
    })
    const second = store.create({
      title: '第二次会议',
      sourceType: 'upload',
      fileName: 'b.wav',
      mimeType: 'audio/wav',
      audioSize: audio.byteLength,
      durationSeconds: 1.2,
      audio,
    })
    expect(store.list().map((item) => item.id)).toEqual([second.id, first.id])
    expect(fs.existsSync(store.audioPath(first.id))).toBe(true)
    expect(store.audioBuffer(second.id).byteLength).toBe(audio.byteLength)
  })

  it('转写分段与双风格纪要可落库并再次读取', () => {
    const store = createStore()
    const audio = buildSilenceWav(1)
    const meeting = store.create({
      title: '评审会',
      sourceType: 'mic',
      fileName: 'a.wav',
      mimeType: 'audio/wav',
      audioSize: audio.byteLength,
      durationSeconds: 2,
      audio,
    })
    store.replaceSegments(meeting.id, {
      segments: transcript.segments,
      provider: transcript.provider,
      durationSeconds: transcript.durationSeconds,
      speakerCount: transcript.speakerCount,
    })
    const patch = { summary: '结论明确', viewpoints: '- 方案 A 可行', decisions: '采用 A', todos: '本周完成', openIssues: '无' }
    store.upsertMinutes(meeting.id, 'formal', patch, '百炼 · qwen-plus')
    store.upsertMinutes(meeting.id, 'concise', patch, '百炼 · qwen-plus')
    const detail = store.get(meeting.id)!
    expect(detail.segments).toHaveLength(2)
    expect(detail.minutes.map((item) => item.style).sort()).toEqual(['concise', 'formal'])
    expect(detail.meeting.speakerCount).toBe(2)
    expect(detail.minutes[0].fullMarkdown).toContain('# 评审会')
    expect(detail.minutes[0].fullMarkdown).toContain('采用 A')

    const saved = store.saveMinutes(meeting.id, 'formal', { ...patch, summary: '手动修改后的摘要' })
    expect(saved.minutes.find((item) => item.style === 'formal')?.edited).toBe(1)
    expect(saved.minutes.find((item) => item.style === 'formal')?.summary).toBe('手动修改后的摘要')
  })

  it('删除会议同步删除音频，关键词搜索命中标题', () => {
    const store = createStore()
    const audio = buildSilenceWav(1)
    const target = store.create({
      title: '季度规划',
      sourceType: 'mic',
      fileName: 'a.wav',
      mimeType: 'audio/wav',
      audioSize: audio.byteLength,
      durationSeconds: 1,
      audio,
    })
    store.create({
      title: '日常站会',
      sourceType: 'mic',
      fileName: 'b.wav',
      mimeType: 'audio/wav',
      audioSize: audio.byteLength,
      durationSeconds: 1,
      audio,
    })
    expect(store.list('规划')).toHaveLength(1)
    const audioPath = store.audioPath(target.id)
    store.delete(target.id)
    expect(fs.existsSync(audioPath)).toBe(false)
    expect(store.get(target.id)).toBeUndefined()
  })
})
