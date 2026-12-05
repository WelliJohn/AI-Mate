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

const { decryptString, encryptString, isEncryptionAvailable } = vi.hoisted(() => ({
  decryptString: vi.fn(),
  encryptString: vi.fn(),
  isEncryptionAvailable: vi.fn(),
}))

vi.mock('electron', () => ({
  safeStorage: { isEncryptionAvailable, encryptString, decryptString },
}))

import { VideoProviderStore, initVideoVault } from '../src/main/video/video-provider-store'
import { VideoStore } from '../src/main/video/video-store'
import { VideoService } from '../src/main/video/video-service'
import type { VideoGenerateInput } from '../src/shared/video-types'

let root: string
let providerStore: VideoProviderStore
let videoStore: VideoStore

beforeEach(() => {
  vi.clearAllMocks()
  isEncryptionAvailable.mockReturnValue(true)
  encryptString.mockImplementation((plain: string) => Buffer.from(`enc:${plain}`))
  decryptString.mockImplementation((buf: Buffer) => Buffer.from(buf).toString('utf8').replace(/^enc:/, ''))
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aimate-video-service-'))
  initVideoVault(root)
  providerStore = new VideoProviderStore(root)
  providerStore.create({
    name: '通义万相',
    kind: 'dashscope-wan',
    baseURL: 'https://dashscope.aliyuncs.com',
    apiKey: 'sk-1',
  })
  videoStore = new VideoStore(root)
})

afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

function input(overrides: Partial<VideoGenerateInput> = {}): VideoGenerateInput {
  return {
    prompt: '一只橘猫在阳光下伸懒腰',
    ratio: '16:9',
    resolution: '720P',
    durationSeconds: 5,
    generateAudio: true,
    watermark: false,
    ...overrides,
  }
}

describe('VideoService 文生视频流水线', () => {
  it('提交任务后轮询并下载视频到本地', async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const target = String(url)
      if (target.includes('video-synthesis')) {
        return new Response(JSON.stringify({ output: { task_id: 'task-1', task_status: 'PENDING' } }), { status: 200 })
      }
      if (target.includes('/tasks/task-1')) {
        return new Response(JSON.stringify({
          output: { task_status: 'SUCCEEDED', video_url: 'https://cdn.example.com/video.mp4' },
        }), { status: 200 })
      }
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'content-length': '4' },
      })
    })
    const service = new VideoService({ store: videoStore, providers: providerStore, fetcher: fetchMock as unknown as typeof fetch, pollIntervalMs: 10_000_000 })
    const record = await service.submit(input())
    expect(record.status).toBe('running')
    expect(record.providerTaskId).toBe('task-1')
    expect(record.durationSeconds).toBe(5)

    await service.poll(record.id)
    const done = service.get(record.id)
    expect(done.status).toBe('succeeded')
    expect(done.fileSize).toBe(4)
    expect(fs.readFileSync(videoStore.videoPath(record.id))).toEqual(Buffer.from([1, 2, 3, 4]))
  })

  it('厂商任务失败时记录错误信息，可重新生成', async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes('video-synthesis')) {
        return new Response(JSON.stringify({ output: { task_id: 'task-2' } }), { status: 200 })
      }
      return new Response(JSON.stringify({
        output: { task_status: 'FAILED', code: 'InvalidParameter', message: '提示词不合规' },
      }), { status: 200 })
    })
    const service = new VideoService({ store: videoStore, providers: providerStore, fetcher: fetchMock as unknown as typeof fetch, pollIntervalMs: 10_000_000 })
    const record = await service.submit(input())
    await service.poll(record.id)
    const failed = service.get(record.id)
    expect(failed.status).toBe('failed')
    expect(failed.errorMessage).toBe('提示词不合规')
  })

  it('未配置服务时拒绝提交', async () => {
    const emptyRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aimate-video-empty-'))
    try {
      initVideoVault(emptyRoot)
      const emptyProviders = new VideoProviderStore(emptyRoot)
      const emptyStore = new VideoStore(emptyRoot)
      const service = new VideoService({ store: emptyStore, providers: emptyProviders, pollIntervalMs: 10_000_000 })
      await expect(service.submit(input())).rejects.toThrow(/尚未配置视频生成服务/)
    } finally {
      fs.rmSync(emptyRoot, { recursive: true, force: true })
    }
  })

  it('探活不会创建生成任务', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 404 }))
    const service = new VideoService({ store: videoStore, providers: providerStore, fetcher: fetchMock as unknown as typeof fetch, pollIntervalMs: 10_000_000 })
    const result = await service.test({
      name: '通义万相',
      kind: 'dashscope-wan',
      baseURL: 'https://dashscope.aliyuncs.com',
      apiKey: 'sk-1',
    })
    expect(result.success).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/v1/tasks/')
  })
})
