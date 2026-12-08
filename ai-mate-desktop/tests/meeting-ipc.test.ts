/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const { decryptString, encryptString, isEncryptionAvailable } = vi.hoisted(() => ({
  decryptString: vi.fn(),
  encryptString: vi.fn(),
  isEncryptionAvailable: vi.fn(),
}))

vi.mock('electron', () => ({
  safeStorage: { isEncryptionAvailable, encryptString, decryptString },
  protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  session: { defaultSession: { setPermissionRequestHandler: vi.fn() } },
  systemPreferences: { getMediaAccessStatus: vi.fn(), askForMediaAccess: vi.fn() },
  dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() },
}))

import type { IpcMain } from 'electron'
import { AsrStore, initAsrVault } from '../src/main/asr/asr-store'
import { AsrService } from '../src/main/asr/asr-service'
import { MeetingStore } from '../src/main/meeting/meeting-store'
import { MeetingService } from '../src/main/meeting/meeting-service'
import { registerAsrIpc, registerMeetingIpc } from '../src/main/services/meeting-ipc'
import { buildSilenceWav } from '../src/main/asr/audio'

function fakeIpc(): { ipc: IpcMain; handlers: Map<string, (...args: unknown[]) => unknown> } {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const ipc = {
    handle: (channel: string, listener: (...args: unknown[]) => unknown) => { handlers.set(channel, listener) },
    on: vi.fn(),
  } as unknown as IpcMain
  return { ipc, handlers }
}

let root: string

beforeEach(() => {
  vi.clearAllMocks()
  isEncryptionAvailable.mockReturnValue(true)
  encryptString.mockImplementation((plain: string) => Buffer.from(`enc:${plain}`))
  decryptString.mockImplementation((buf: Buffer) => Buffer.from(buf).toString('utf8').replace(/^enc:/, ''))
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aimate-meeting-ipc-'))
  initAsrVault(root)
})

describe('会议与 ASR IPC 参数校验', () => {
  it('ASR 通道：未知类型、缺字段与非法编号被拒绝', async () => {
    const asrStore = new AsrStore(root)
    const { ipc, handlers } = fakeIpc()
    registerAsrIpc(ipc, { asrStore, asr: new AsrService(asrStore) })

    await expect(handlers.get('asr:create')!({}, { kind: 'unknown-vendor', name: 'x', baseURL: 'https://a.com' })).rejects.toThrow(/服务类型/)
    await expect(handlers.get('asr:create')!({}, { kind: 'dashscope', name: 'x', baseURL: 'not-url', apiKey: 'sk-x' })).rejects.toThrow(/http/)
    await expect(handlers.get('asr:update')!({}, '', { kind: 'dashscope', name: 'x', baseURL: 'https://a.com' })).rejects.toThrow(/编号/)
    await expect(handlers.get('asr:set-enabled')!({}, 'id', 'yes')).rejects.toThrow(/启用状态/)
    await expect(handlers.get('asr:test')!({}, null)).rejects.toThrow(/参数无效|服务类型/)
  })

  it('ASR 通道：合法本地服务可创建并设为激活', async () => {
    const asrStore = new AsrStore(root)
    const { ipc, handlers } = fakeIpc()
    registerAsrIpc(ipc, { asrStore, asr: new AsrService(asrStore) })

    const created = await handlers.get('asr:create')!({}, {
      kind: 'local-http',
      name: '本机 sherpa',
      baseURL: 'http://127.0.0.1:8000',
    }) as { id: string }
    const active = await handlers.get('asr:set-active')!({}, created.id)
    expect(active).toMatchObject({ name: '本机 sherpa' })
    expect(await handlers.get('asr:list')!()).toHaveLength(1)
  })

  it('会议通道：编号、风格与音频体均做校验', async () => {
    const meetingStore = new MeetingStore(root)
    const service = new MeetingService({
      store: meetingStore,
      asr: { transcribe: vi.fn() } as never,
      modelFactory: vi.fn(),
    })
    const { ipc, handlers } = fakeIpc()
    registerMeetingIpc(ipc, {
      meetings: service,
      meetingStore,
      asrStore: new AsrStore(root),
      asr: new AsrService(new AsrStore(root)),
      getWindow: () => null,
    })

    await expect(handlers.get('meeting:detail')!({}, -3)).rejects.toThrow(/编号/)
    await expect(handlers.get('meeting:detail')!({}, 'abc')).rejects.toThrow(/编号/)
    await expect(handlers.get('meeting:minutes-save')!({}, 0, 'weird', {})).rejects.toThrow(/编号/)
    await expect(handlers.get('meeting:minutes-save')!({}, 1, 'weird', {})).rejects.toThrow(/纪要风格/)
    await expect(handlers.get('meeting:upload-audio')!({}, { fileName: 'a.wav', data: 'not-bytes' })).rejects.toThrow(/音频数据/)
    await expect(handlers.get('meeting:live-transcribe')!({}, 'not-bytes')).rejects.toThrow(/实时识别音频数据无效/)
  })

  it('会议通道：WAV 上传成功后返回 pending 记录', async () => {
    const meetingStore = new MeetingStore(root)
    const service = new MeetingService({
      store: meetingStore,
      asr: { transcribe: vi.fn(async () => { throw new Error('should not resolve in test') }) } as never,
      modelFactory: vi.fn(),
    })
    const { ipc, handlers } = fakeIpc()
    registerMeetingIpc(ipc, {
      meetings: service,
      meetingStore,
      asrStore: new AsrStore(root),
      asr: new AsrService(new AsrStore(root)),
      getWindow: () => null,
    })
    const record = await handlers.get('meeting:upload-audio')!({}, {
      sourceType: 'mic',
      fileName: 'meeting.wav',
      data: new Uint8Array(buildSilenceWav(1)),
    }) as { id: number; taskStatus: string }
    expect(record.taskStatus).toBe('pending')
    expect(await handlers.get('meeting:list')!()).toHaveLength(1)
    service.remove(record.id)
  })
})
