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
import type { VideoRecord } from '../../shared/video-types'

interface VideoFile {
  schemaVersion: 1
  lastId: number
  records: VideoRecord[]
}

export type VideoRecordInput = Omit<VideoRecord, 'id' | 'createTime' | 'updateTime'>

const FILE = 'videos.json'
const MEDIA_DIR = 'videos'

function localTime(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function emptyFile(): VideoFile {
  return { schemaVersion: 1, lastId: 0, records: [] }
}

/**
 * 视频本地存储：任务元数据落 videos.json，生成结果落 videos/{id}.mp4。
 * 完全本地优先，删除任务时同步删除视频文件。
 */
export class VideoStore {
  readonly root: string
  private cache: VideoFile | undefined

  constructor(root: string) {
    this.root = root
    fs.mkdirSync(this.mediaRoot(), { recursive: true })
    if (!fs.existsSync(this.file())) this.write(emptyFile())
  }

  private file(): string {
    return path.join(this.root, FILE)
  }

  private mediaRoot(): string {
    return path.join(this.root, MEDIA_DIR)
  }

  videoPath(id: number): string {
    return path.join(this.mediaRoot(), `${id}.mp4`)
  }

  private read(): VideoFile {
    if (this.cache) return structuredClone(this.cache)
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file(), 'utf8')) as VideoFile
      if (!parsed || !Array.isArray(parsed.records)) throw new Error('invalid video file')
      this.cache = parsed
    } catch {
      try {
        if (fs.existsSync(this.file())) fs.renameSync(this.file(), `${this.file()}.broken-${Date.now()}`)
      } catch {
        // 备份失败也继续用空数据启动，避免阻塞应用。
      }
      this.cache = emptyFile()
      this.write(this.cache)
    }
    return structuredClone(this.cache)
  }

  private write(value: VideoFile): VideoFile {
    const temporary = `${this.file()}.${process.pid}.tmp`
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 })
    fs.renameSync(temporary, this.file())
    this.cache = structuredClone(value)
    return structuredClone(value)
  }

  list(): VideoRecord[] {
    return this.read().records
      .slice()
      .sort((a, b) => (b.createTime.localeCompare(a.createTime) || b.id - a.id))
  }

  get(id: number): VideoRecord | undefined {
    const found = this.read().records.find((record) => record.id === id)
    return found ? { ...found } : undefined
  }

  create(input: VideoRecordInput): VideoRecord {
    const file = this.read()
    const id = file.lastId + 1
    const now = localTime()
    const record: VideoRecord = {
      ...input,
      id,
      createTime: now,
      updateTime: now,
    }
    file.lastId = id
    file.records.push(record)
    this.write(file)
    return { ...record }
  }

  update(id: number, patch: Partial<VideoRecordInput>): VideoRecord {
    const file = this.read()
    const index = file.records.findIndex((record) => record.id === id)
    if (index < 0) throw new Error('视频任务不存在或已删除')
    const next: VideoRecord = {
      ...file.records[index],
      ...patch,
      id,
      updateTime: localTime(),
    }
    file.records[index] = next
    this.write(file)
    return { ...next }
  }

  delete(id: number): void {
    const file = this.read()
    file.records = file.records.filter((record) => record.id !== id)
    this.write(file)
    try { fs.rmSync(this.videoPath(id), { force: true }) } catch { /* 文件已不存在时忽略 */ }
  }

  saveVideo(id: number, data: Buffer): { fileName: string; fileSize: number } {
    if (!data.length) throw new Error('下载到的视频内容为空')
    const target = this.videoPath(id)
    const temporary = `${target}.${process.pid}.tmp`
    fs.writeFileSync(temporary, data, { mode: 0o600 })
    fs.renameSync(temporary, target)
    return { fileName: path.basename(target), fileSize: data.byteLength }
  }

  readVideo(id: number): { path: string; mimeType: string } {
    const target = this.videoPath(id)
    if (!fs.existsSync(target)) throw new Error('视频文件不存在，可能已被移动或删除')
    return { path: target, mimeType: 'video/mp4' }
  }
}
