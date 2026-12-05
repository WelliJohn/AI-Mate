/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import { Readable } from 'node:stream'
import { BrowserWindow, dialog, protocol } from 'electron'
import type { IpcMain } from 'electron'
import { VIDEO_TEMPLATES } from '../../shared/video-types'
import { listVideoModels } from '../providers/model-catalog'
import type {
  VideoAspectRatio,
  VideoGenerateInput,
  VideoProviderDraft,
  VideoProviderKind,
  VideoResolution,
} from '../../shared/video-types'
import type { VideoProviderStore } from '../video/video-provider-store'
import type { VideoStore } from '../video/video-store'
import type { VideoService } from '../video/video-service'

export interface VideoIpcContext {
  videos: VideoService
  videoStore: VideoStore
  videoProviders: VideoProviderStore
  getWindow: () => BrowserWindow | null
}

const RATIOS: VideoAspectRatio[] = ['16:9', '9:16', '1:1', '4:3', '3:4']
const RESOLUTIONS: VideoResolution[] = ['480P', '720P', '1080P']

function videoId(value: unknown): number {
  const id = Number(value)
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('视频任务编号无效')
  return id
}

function videoKind(value: unknown): VideoProviderKind {
  const found = VIDEO_TEMPLATES.find((template) => template.kind === value)
  if (!found) throw new Error('不支持的视频生成服务类型')
  return found.kind
}

function normalizeDraft(value: unknown): VideoProviderDraft {
  if (!value || typeof value !== 'object') throw new Error('视频生成服务参数无效')
  const input = value as Record<string, unknown>
  const text = (key: string) => typeof input[key] === 'string' ? String(input[key]) : undefined
  return {
    id: text('id'),
    name: text('name') || '',
    kind: videoKind(input.kind),
    baseURL: text('baseURL') || '',
    model: text('model'),
    apiKey: text('apiKey'),
    clearApiKey: input.clearApiKey === true,
    enabled: input.enabled !== false,
    timeoutSeconds: Number(input.timeoutSeconds) || undefined,
  }
}

function videoModelCatalogInput(value: unknown, context: VideoIpcContext): Parameters<typeof listVideoModels>[0] {
  if (!value || typeof value !== 'object') throw new Error('模型清单参数无效')
  const input = value as Record<string, unknown>
  const text = (key: string) => typeof input[key] === 'string' ? String(input[key]) : undefined
  const id = text('id')
  const existing = id ? context.videoProviders.get(id) : undefined
  const kind = existing?.kind || (VIDEO_TEMPLATES.find((template) => template.kind === input.kind)?.kind)
  if (!kind) throw new Error('不支持的视频生成服务类型')
  const draftKey = text('apiKey')?.trim()
  return {
    kind,
    baseURL: text('baseURL')?.trim() || existing?.baseURL || '',
    apiKey: draftKey || (existing ? context.videoProviders.resolveSecret(existing.id) : undefined),
  }
}

function normalizeInput(value: unknown): VideoGenerateInput {
  if (!value || typeof value !== 'object') throw new Error('视频生成参数无效')
  const input = value as Record<string, unknown>
  const prompt = typeof input.prompt === 'string' ? input.prompt : ''
  if (!prompt.trim()) throw new Error('请填写视频提示词')
  const ratio = RATIOS.includes(input.ratio as VideoAspectRatio) ? input.ratio as VideoAspectRatio : '16:9'
  const resolution = RESOLUTIONS.includes(input.resolution as VideoResolution) ? input.resolution as VideoResolution : '720P'
  return {
    prompt,
    negativePrompt: typeof input.negativePrompt === 'string' ? input.negativePrompt : undefined,
    ratio,
    resolution,
    durationSeconds: Number(input.durationSeconds) || 5,
    generateAudio: input.generateAudio !== false,
    watermark: input.watermark === true,
    providerId: typeof input.providerId === 'string' && input.providerId ? input.providerId : undefined,
  }
}

function streamFile(file: string, start?: number, end?: number): BodyInit {
  const readable = start === undefined
    ? fs.createReadStream(file)
    : fs.createReadStream(file, { start, end })
  return Readable.toWeb(readable) as unknown as BodyInit
}

/** aimate-video://video/{id}：从本地视频目录按 Range 读取，支持拖动进度条。 */
export function registerVideoProtocol(videoStore: VideoStore): void {
  protocol.handle('aimate-video', async (request) => {
    try {
      const url = new URL(request.url)
      if (url.hostname !== 'video') return new Response('not found', { status: 404 })
      const id = videoId(url.pathname.replace(/^\//, ''))
      const video = videoStore.readVideo(id)
      const stat = await fs.promises.stat(video.path)
      const total = stat.size
      const range = request.headers.get('range')
      const headers = new Headers({
        'content-type': video.mimeType,
        'accept-ranges': 'bytes',
        'cache-control': 'no-store',
      })
      if (!range) {
        headers.set('content-length', String(total))
        return new Response(streamFile(video.path), { status: 200, headers })
      }
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
      if (!match) return new Response('invalid range', { status: 416, headers: { 'content-range': `bytes */${total}` } })
      const start = match[1] ? Number(match[1]) : 0
      const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
        return new Response('range not satisfiable', { status: 416, headers: { 'content-range': `bytes */${total}` } })
      }
      headers.set('content-length', String(end - start + 1))
      headers.set('content-range', `bytes ${start}-${end}/${total}`)
      return new Response(streamFile(video.path, start, end), { status: 206, headers })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return new Response(message, { status: 404 })
    }
  })
}

export function registerVideoIpc(ipcMain: IpcMain, context: VideoIpcContext): void {
  const { videos, videoProviders, getWindow } = context

  ipcMain.handle('video:templates', async () => VIDEO_TEMPLATES)
  ipcMain.handle('video:providers:list', async () => videoProviders.list())
  ipcMain.handle('video:providers:active', async () => videoProviders.active())
  ipcMain.handle('video:providers:create', async (_event, draft: unknown) => videoProviders.create(normalizeDraft(draft)))
  ipcMain.handle('video:providers:update', async (_event, id: unknown, draft: unknown) => {
    if (typeof id !== 'string' || !id) throw new Error('视频生成服务编号无效')
    return videoProviders.update(id, normalizeDraft(draft))
  })
  ipcMain.handle('video:providers:delete', async (_event, id: unknown) => {
    if (typeof id !== 'string' || !id) throw new Error('视频生成服务编号无效')
    return videoProviders.remove(id)
  })
  ipcMain.handle('video:providers:set-active', async (_event, id: unknown) => {
    if (typeof id !== 'string' || !id) throw new Error('视频生成服务编号无效')
    return videoProviders.setActive(id)
  })
  ipcMain.handle('video:providers:set-enabled', async (_event, id: unknown, enabled: unknown) => {
    if (typeof id !== 'string' || !id) throw new Error('视频生成服务编号无效')
    if (typeof enabled !== 'boolean') throw new Error('启用状态无效')
    return videoProviders.setEnabled(id, enabled)
  })
  ipcMain.handle('video:providers:test', async (_event, draft: unknown) => videos.test(normalizeDraft(draft)))
  ipcMain.handle('video:providers:models', async (_event, draft: unknown) => listVideoModels(videoModelCatalogInput(draft, context)))

  ipcMain.handle('video:list', async () => videos.list())
  ipcMain.handle('video:get', async (_event, id: unknown) => videos.get(videoId(id)))
  ipcMain.handle('video:submit', async (_event, input: unknown) => videos.submit(normalizeInput(input)))
  ipcMain.handle('video:retry', async (_event, id: unknown) => videos.retry(videoId(id)))
  ipcMain.handle('video:rename', async (_event, id: unknown, title: unknown) => {
    if (typeof title !== 'string') throw new Error('视频标题无效')
    return videos.rename(videoId(id), title)
  })
  ipcMain.handle('video:delete', async (_event, id: unknown) => videos.remove(videoId(id)))
  ipcMain.handle('video:file-path', async (_event, id: unknown) => videos.filePath(videoId(id)))
  ipcMain.handle('video:export', async (_event, id: unknown) => {
    const win = getWindow()
    if (!win) throw new Error('应用窗口尚未就绪')
    const record = videos.get(videoId(id))
    const source = videos.filePath(record.id)
    const result = await dialog.showSaveDialog(win, {
      title: '导出生成的视频',
      defaultPath: `${record.title.replace(/[\\/:*?"<>|]/g, '_') || 'AI 视频'}.mp4`,
      filters: [{ name: 'MP4 视频', extensions: ['mp4'] }],
    })
    if (result.canceled || !result.filePath) return null
    await fs.promises.copyFile(source, result.filePath)
    return result.filePath
  })
}
