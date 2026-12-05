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
import { Readable } from 'node:stream'
import { BrowserWindow, dialog, protocol, session, systemPreferences } from 'electron'
import type { IpcMain } from 'electron'
import type { AsrProviderDraft, AsrProviderKind } from '../../shared/asr-types'
import { ASR_TEMPLATES } from '../../shared/asr-types'
import type { MeetingStyle } from '../../shared/types'
import { listAsrModels } from '../providers/model-catalog'
import type { MeetingStore } from '../meeting/meeting-store'
import type { MeetingService } from '../meeting/meeting-service'
import type { AsrService } from '../asr/asr-service'
import type { AsrStore } from '../asr/asr-store'

export interface MeetingIpcContext {
  meetings: MeetingService
  meetingStore: MeetingStore
  asrStore: AsrStore
  asr: AsrService
  getWindow: () => BrowserWindow | null
}

export interface AsrIpcContext {
  asrStore: AsrStore
  asr: AsrService
}

type MeetingSourceType = 'mic' | 'upload'

const AUDIO_EXTENSIONS = ['wav', 'mp3', 'm4a', 'aac', 'flac', 'ogg', 'webm']
const AUDIO_MIME: Record<string, string> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  webm: 'audio/webm',
}

function meetingId(value: unknown): number {
  const id = Number(value)
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('会议编号无效')
  return id
}

function meetingStyle(value: unknown): MeetingStyle {
  if (value !== 'concise' && value !== 'formal') throw new Error('纪要风格无效')
  return value
}

function asrKind(value: unknown): AsrProviderKind {
  const found = ASR_TEMPLATES.find((template) => template.kind === value)
  if (!found) throw new Error('不支持的语音识别服务类型')
  return found.kind
}

function normalizeDraft(value: unknown): AsrProviderDraft {
  if (!value || typeof value !== 'object') throw new Error('语音识别服务参数无效')
  const input = value as Record<string, unknown>
  const text = (key: string) => typeof input[key] === 'string' ? String(input[key]) : undefined
  return {
    id: text('id'),
    name: text('name') || '',
    kind: asrKind(input.kind),
    baseURL: text('baseURL') || '',
    model: text('model'),
    language: text('language'),
    appId: text('appId'),
    resourceId: text('resourceId'),
    apiKey: text('apiKey'),
    apiSecret: text('apiSecret'),
    clearApiKey: input.clearApiKey === true,
    clearApiSecret: input.clearApiSecret === true,
    enabled: input.enabled !== false,
    timeoutSeconds: Number(input.timeoutSeconds) || undefined,
  }
}

function asrModelCatalogInput(value: unknown, context: AsrIpcContext): Parameters<typeof listAsrModels>[0] {
  if (!value || typeof value !== 'object') throw new Error('模型清单参数无效')
  const input = value as Record<string, unknown>
  const text = (key: string) => typeof input[key] === 'string' ? String(input[key]) : undefined
  const id = text('id')
  const existing = id ? context.asrStore.get(id) : undefined
  const kind = existing?.kind || (ASR_TEMPLATES.find((template) => template.kind === input.kind)?.kind)
  if (!kind) throw new Error('不支持的语音识别服务类型')
  const draftKey = text('apiKey')?.trim()
  const apiKey = draftKey || (existing ? context.asrStore.resolveSecret(existing.id).apiKey : undefined)
  return {
    kind,
    baseURL: text('baseURL')?.trim() || existing?.baseURL || '',
    apiKey,
    appId: text('appId')?.trim() || existing?.appId,
    resourceId: text('resourceId')?.trim() || existing?.resourceId,
  }
}

/**
 * 自定义协议必须在 app ready 前登记为特权 scheme，否则 <audio>/<video> 与 Range 请求会被拦截。
 * 会议音频与生成视频共用同一批特权设置，一次性登记避免多次调用覆盖。
 */
export function registerMeetingScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'aimate-meeting', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } },
    { scheme: 'aimate-video', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } },
  ])
}

/** 仅允许主窗口使用麦克风；其他来源的媒体请求一律拒绝。 */
export function registerMeetingMediaPermissions(getWindow: () => BrowserWindow | null): void {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const window = getWindow()
    if (permission === 'media' && window && webContents === window.webContents) {
      callback(true)
      return
    }
    callback(false)
  })
}

export async function ensureMicrophoneAccess(): Promise<boolean> {
  // Windows 没有 Electron 的 askForMediaAccess，getUserMedia 会触发系统隐私提示；
  // 这里只拦截已被系统明确拒绝/限制的情况，避免用户看到「已阻止」却没有任何提示。
  if (process.platform === 'win32') {
    const status = systemPreferences.getMediaAccessStatus('microphone')
    return status !== 'denied' && status !== 'restricted'
  }
  if (process.platform !== 'darwin') return true
  const status = systemPreferences.getMediaAccessStatus('microphone')
  if (status === 'granted') return true
  if (status === 'denied' || status === 'restricted') return false
  return systemPreferences.askForMediaAccess('microphone')
}

function streamFile(file: string, start?: number, end?: number): BodyInit {
  const readable = start === undefined
    ? fs.createReadStream(file)
    : fs.createReadStream(file, { start, end })
  return Readable.toWeb(readable) as unknown as BodyInit
}

/** aimate-meeting://audio/{id}：从本地会议目录按 Range 读取音频，支持拖动进度条。 */
export function registerMeetingProtocol(meetingStore: MeetingStore): void {
  protocol.handle('aimate-meeting', async (request) => {
    try {
      const url = new URL(request.url)
      if (url.hostname !== 'audio') return new Response('not found', { status: 404 })
      const id = meetingId(url.pathname.replace(/^\//, ''))
      const audio = meetingStore.readAudio(id)
      const stat = await fs.promises.stat(audio.path)
      const total = stat.size
      const range = request.headers.get('range')
      const headers = new Headers({
        'content-type': audio.mimeType,
        'accept-ranges': 'bytes',
        'cache-control': 'no-store',
      })
      if (!range) {
        headers.set('content-length', String(total))
        return new Response(streamFile(audio.path), { status: 200, headers })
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
      return new Response(streamFile(audio.path, start, end), { status: 206, headers })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return new Response(message, { status: 404 })
    }
  })
}

export function registerMeetingIpc(ipcMain: IpcMain, context: MeetingIpcContext): void {
  const { meetings, getWindow } = context

  ipcMain.handle('meeting:list', async (_event, keyword?: unknown) => {
    if (keyword !== undefined && typeof keyword !== 'string') throw new Error('搜索关键词无效')
    return meetings.list(keyword || undefined)
  })

  ipcMain.handle('meeting:detail', async (_event, id: unknown) => meetings.detail(meetingId(id)))

  ipcMain.handle('meeting:upload-audio', async (_event, input: unknown) => {
    if (!input || typeof input !== 'object') throw new Error('音频参数无效')
    const value = input as Record<string, unknown>
    if (typeof value.fileName !== 'string' || !(value.data instanceof Uint8Array)) throw new Error('音频数据无效')
    const sourceType: MeetingSourceType = value.sourceType === 'mic' ? 'mic' : 'upload'
    return meetings.upload({
      title: typeof value.title === 'string' ? value.title : undefined,
      sourceType,
      fileName: value.fileName,
      data: value.data,
    })
  })

  ipcMain.handle('meeting:pick-audio', async () => {
    const win = getWindow()
    if (!win) throw new Error('应用窗口尚未就绪')
    const result = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [{ name: '音频文件', extensions: AUDIO_EXTENSIONS }],
    })
    if (result.canceled || !result.filePaths.length) return null
    const source = result.filePaths[0]
    const stat = await fs.promises.stat(source)
    if (!stat.isFile()) throw new Error('选择的不是文件')
    if (stat.size > 300 * 1024 * 1024) throw new Error('音频文件不能超过 300MB')
    const fileName = path.basename(source)
    const extension = path.extname(fileName).slice(1).toLowerCase()
    const data = await fs.promises.readFile(source)
    return { fileName, mimeType: AUDIO_MIME[extension] || 'application/octet-stream', data: new Uint8Array(data) }
  })

  ipcMain.handle('meeting:retry', async (_event, id: unknown) => meetings.retry(meetingId(id)))

  ipcMain.handle('meeting:delete', async (_event, id: unknown) => meetings.remove(meetingId(id)))

  ipcMain.handle('meeting:rename', async (_event, id: unknown, title: unknown) => {
    if (typeof title !== 'string') throw new Error('会议标题无效')
    return meetings.rename(meetingId(id), title)
  })

  ipcMain.handle('meeting:minutes-save', async (_event, id: unknown, style: unknown, patch: unknown) => {
    return meetings.saveMinutes(meetingId(id), meetingStyle(style), patch)
  })

  ipcMain.handle('meeting:export', async (_event, id: unknown, style: unknown) => {
    const win = getWindow()
    if (!win) throw new Error('应用窗口尚未就绪')
    const meeting = meetings.detail(meetingId(id))
    const normalized = meetingStyle(style)
    const minutes = meeting.minutes.find((item) => item.style === normalized)
    if (!minutes) throw new Error('该风格纪要尚未生成，暂时无法导出')
    const result = await dialog.showSaveDialog(win, {
      title: '导出会议纪要',
      defaultPath: `${meeting.meeting.title.replace(/[\\/:*?"<>|]/g, '_')}-${normalized === 'concise' ? '简洁版' : '正式版'}.md`,
      filters: [{ name: 'Markdown 文本', extensions: ['md'] }, { name: '纯文本', extensions: ['txt'] }],
    })
    if (result.canceled || !result.filePath) return null
    await fs.promises.writeFile(result.filePath, minutes.fullMarkdown, 'utf-8')
    return result.filePath
  })

  ipcMain.handle('meeting:live-transcribe', async (_event, wav: unknown) => {
    if (!(wav instanceof Uint8Array)) throw new Error('实时识别音频数据无效')
    return meetings.liveTranscribe(wav)
  })

  ipcMain.handle('meeting:prepare-microphone', async () => ensureMicrophoneAccess())
}

export function registerAsrIpc(ipcMain: IpcMain, context: AsrIpcContext): void {
  const { asrStore, asr } = context

  ipcMain.handle('asr:templates', async () => ASR_TEMPLATES)
  ipcMain.handle('asr:list', async () => asrStore.list())
  ipcMain.handle('asr:active', async () => asrStore.active())
  ipcMain.handle('asr:create', async (_event, draft: unknown) => asrStore.create(normalizeDraft(draft)))
  ipcMain.handle('asr:update', async (_event, id: unknown, draft: unknown) => {
    if (typeof id !== 'string' || !id) throw new Error('语音识别服务编号无效')
    return asrStore.update(id, normalizeDraft(draft))
  })
  ipcMain.handle('asr:delete', async (_event, id: unknown) => {
    if (typeof id !== 'string' || !id) throw new Error('语音识别服务编号无效')
    return asrStore.remove(id)
  })
  ipcMain.handle('asr:set-active', async (_event, id: unknown) => {
    if (typeof id !== 'string' || !id) throw new Error('语音识别服务编号无效')
    return asrStore.setActive(id)
  })
  ipcMain.handle('asr:set-enabled', async (_event, id: unknown, enabled: unknown) => {
    if (typeof id !== 'string' || !id) throw new Error('语音识别服务编号无效')
    if (typeof enabled !== 'boolean') throw new Error('启用状态无效')
    return asrStore.setEnabled(id, enabled)
  })
  ipcMain.handle('asr:test', async (_event, draft: unknown) => asr.test(normalizeDraft(draft)))
  ipcMain.handle('asr:models', async (_event, draft: unknown) => listAsrModels(asrModelCatalogInput(draft, context)))
}
