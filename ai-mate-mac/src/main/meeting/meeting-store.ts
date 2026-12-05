/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import path from 'node:path'
import type {
  MeetingDetail,
  MeetingMinutes,
  MeetingMinutesPatch,
  MeetingRecord,
  MeetingSegment,
  MeetingSourceType,
  MeetingStyle,
  MeetingTaskStatus,
} from '../../shared/types'
import { minutesToMarkdown } from '../../shared/meeting'
import type { AsrSegment } from '../../shared/asr-types'

interface MeetingEntry {
  meeting: MeetingRecord
  segments: MeetingSegment[]
  minutes: MeetingMinutes[]
}

interface MeetingFile {
  schemaVersion: 1
  lastId: number
  entries: MeetingEntry[]
}

export interface CreateMeetingInput {
  title: string
  sourceType: MeetingSourceType
  fileName: string
  mimeType: string
  audioSize: number
  durationSeconds: number
  audio: Buffer
}

export interface MeetingAudioFile {
  path: string
  mimeType: string
}

const FILE = 'meetings.json'
const AUDIO_DIR = 'audio'

function localTime(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function emptyFile(): MeetingFile {
  return { schemaVersion: 1, lastId: 0, entries: [] }
}

/**
 * 会议本地存储：元数据、转写稿与纪要落在 meetings.json，音频落在 meetings/audio/{id}.wav。
 * 完全本地优先，不依赖云端数据库；删除会议时同步删除音频。
 */
export class MeetingStore {
  readonly root: string
  private cache: MeetingFile | undefined

  constructor(root: string) {
    this.root = root
    fs.mkdirSync(this.audioRoot(), { recursive: true })
    if (!fs.existsSync(this.file())) this.write(emptyFile())
  }

  private file(): string {
    return path.join(this.root, FILE)
  }

  private audioRoot(): string {
    return path.join(this.root, AUDIO_DIR)
  }

  audioPath(id: number): string {
    return path.join(this.audioRoot(), `${id}.wav`)
  }

  private read(): MeetingFile {
    if (this.cache) return structuredClone(this.cache)
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file(), 'utf8')) as MeetingFile
      if (!parsed || !Array.isArray(parsed.entries)) throw new Error('invalid meeting file')
      this.cache = parsed
    } catch {
      // 损坏时备份原文件，避免静默丢失用户数据。
      try {
        if (fs.existsSync(this.file())) fs.renameSync(this.file(), `${this.file()}.broken-${Date.now()}`)
      } catch {
        // 备份失败也继续用空数据启动，至少不阻塞应用。
      }
      this.cache = emptyFile()
      this.write(this.cache)
    }
    return structuredClone(this.cache)
  }

  private write(value: MeetingFile): MeetingFile {
    const temporary = `${this.file()}.${process.pid}.tmp`
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 })
    fs.renameSync(temporary, this.file())
    this.cache = structuredClone(value)
    return structuredClone(value)
  }

  private find(file: MeetingFile, id: number): MeetingEntry | undefined {
    return file.entries.find((entry) => entry.meeting.id === id)
  }

  list(keyword?: string): MeetingRecord[] {
    const query = (keyword || '').trim().toLowerCase()
    return this.read()
      .entries
      .map((entry) => entry.meeting)
      .filter((meeting) => !query || meeting.title.toLowerCase().includes(query))
      .sort((a, b) => (b.createTime.localeCompare(a.createTime) || b.id - a.id))
  }

  get(id: number): MeetingDetail | undefined {
    const entry = this.find(this.read(), id)
    if (!entry) return undefined
    return {
      meeting: { ...entry.meeting },
      segments: entry.segments.map((segment) => ({ ...segment })),
      minutes: entry.minutes.map((minutes) => ({ ...minutes })),
    }
  }

  create(input: CreateMeetingInput): MeetingRecord {
    if (!input.audio?.length) throw new Error('音频内容为空，无法创建会议记录')
    const file = this.read()
    const id = file.lastId + 1
    const now = localTime()
    const record: MeetingRecord = {
      id,
      title: input.title.trim().slice(0, 200) || `会议 ${now}`,
      sourceType: input.sourceType,
      fileName: input.fileName || null,
      audioSize: input.audioSize,
      durationSeconds: Math.max(0, Math.round(input.durationSeconds)),
      mimeType: input.mimeType || 'audio/wav',
      taskStatus: 'pending',
      asrProvider: '',
      errorMessage: null,
      speakerCount: 0,
      createTime: now,
      updateTime: now,
    }
    fs.writeFileSync(this.audioPath(id), input.audio, { mode: 0o600 })
    file.lastId = id
    file.entries.push({ meeting: record, segments: [], minutes: [] })
    this.write(file)
    return { ...record }
  }

  updateMeeting(id: number, patch: Partial<MeetingRecord>): MeetingRecord {
    const file = this.read()
    const entry = this.find(file, id)
    if (!entry) throw new Error('会议不存在或已删除')
    entry.meeting = { ...entry.meeting, ...patch, id: entry.meeting.id, updateTime: localTime() }
    this.write(file)
    return { ...entry.meeting }
  }

  setStatus(id: number, taskStatus: MeetingTaskStatus, errorMessage: string | null = null): MeetingRecord | undefined {
    const file = this.read()
    const entry = this.find(file, id)
    if (!entry) return undefined
    entry.meeting.taskStatus = taskStatus
    entry.meeting.errorMessage = errorMessage
    entry.meeting.updateTime = localTime()
    this.write(file)
    return { ...entry.meeting }
  }

  replaceSegments(
    id: number,
    input: {
      segments: AsrSegment[]
      provider: string
      durationSeconds: number
      speakerCount: number
    },
  ): void {
    const file = this.read()
    const entry = this.find(file, id)
    if (!entry) return
    entry.segments = input.segments.map((segment, index) => ({
      id: id * 100000 + index + 1,
      meetingId: id,
      segmentIndex: index,
      speakerLabel: segment.speakerLabel,
      startMs: segment.startMs,
      endMs: segment.endMs,
      content: segment.content,
    }))
    entry.meeting.asrProvider = input.provider
    entry.meeting.durationSeconds = Math.max(entry.meeting.durationSeconds, Math.round(input.durationSeconds))
    entry.meeting.speakerCount = input.speakerCount
    entry.meeting.updateTime = localTime()
    this.write(file)
  }

  upsertMinutes(id: number, style: MeetingStyle, patch: MeetingMinutesPatch, modelName: string | null): MeetingMinutes | undefined {
    const file = this.read()
    const entry = this.find(file, id)
    if (!entry) return undefined
    const existing = entry.minutes.find((minutes) => minutes.style === style)
    const next: MeetingMinutes = {
      id: existing?.id ?? id * 10 + (style === 'concise' ? 1 : 2),
      meetingId: id,
      style,
      summary: patch.summary,
      viewpoints: patch.viewpoints,
      decisions: patch.decisions,
      todos: patch.todos,
      openIssues: patch.openIssues,
      fullMarkdown: '',
      modelName,
      edited: existing?.edited ?? 0,
      updateTime: localTime(),
    }
    next.fullMarkdown = minutesToMarkdown({
      title: entry.meeting.title,
      style,
      summary: next.summary,
      viewpoints: next.viewpoints,
      decisions: next.decisions,
      todos: next.todos,
      openIssues: next.openIssues,
      modelName: next.modelName,
      createTime: entry.meeting.createTime,
    })
    if (existing) entry.minutes[entry.minutes.indexOf(existing)] = next
    else entry.minutes.push(next)
    entry.meeting.updateTime = localTime()
    this.write(file)
    return { ...next }
  }

  saveMinutes(id: number, style: MeetingStyle, patch: MeetingMinutesPatch): MeetingDetail {
    const file = this.read()
    const entry = this.find(file, id)
    if (!entry) throw new Error('会议不存在或已删除')
    const existing = entry.minutes.find((minutes) => minutes.style === style)
    if (!existing) throw new Error('该风格纪要尚未生成，暂时无法编辑')
    existing.summary = patch.summary
    existing.viewpoints = patch.viewpoints
    existing.decisions = patch.decisions
    existing.todos = patch.todos
    existing.openIssues = patch.openIssues
    existing.edited = 1
    existing.updateTime = localTime()
    existing.fullMarkdown = minutesToMarkdown({
      title: entry.meeting.title,
      style,
      summary: existing.summary,
      viewpoints: existing.viewpoints,
      decisions: existing.decisions,
      todos: existing.todos,
      openIssues: existing.openIssues,
      modelName: existing.modelName,
      createTime: entry.meeting.createTime,
    })
    entry.meeting.updateTime = localTime()
    this.write(file)
    return this.get(id)!
  }

  rename(id: number, title: string): MeetingRecord {
    const clean = title.trim().slice(0, 200)
    if (!clean) throw new Error('会议标题不能为空')
    return this.updateMeeting(id, { title: clean })
  }

  delete(id: number): void {
    const file = this.read()
    const entry = this.find(file, id)
    if (!entry) throw new Error('会议不存在或已删除')
    file.entries = file.entries.filter((item) => item.meeting.id !== id)
    this.write(file)
    try {
      const audio = this.audioPath(id)
      if (fs.existsSync(audio)) fs.unlinkSync(audio)
    } catch {
      // 音频删除失败不应阻塞元数据删除；下次启动可再做清理。
    }
  }

  readAudio(id: number): MeetingAudioFile {
    const entry = this.find(this.read(), id)
    if (!entry) throw new Error('会议不存在或已删除')
    const audio = this.audioPath(id)
    if (!fs.existsSync(audio)) throw new Error('会议音频文件已丢失')
    return { path: audio, mimeType: entry.meeting.mimeType || 'audio/wav' }
  }

  audioBuffer(id: number): Buffer {
    return fs.readFileSync(this.readAudio(id).path)
  }
}
