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
import type { VideoProviderDraft } from '../src/shared/video-types'

let root: string

beforeEach(() => {
  vi.clearAllMocks()
  isEncryptionAvailable.mockReturnValue(true)
  encryptString.mockImplementation((plain: string) => Buffer.from(`enc:${plain}`))
  decryptString.mockImplementation((buf: Buffer) => Buffer.from(buf).toString('utf8').replace(/^enc:/, ''))
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aimate-video-'))
  initVideoVault(root)
})

afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

function draft(overrides: Partial<VideoProviderDraft> = {}): VideoProviderDraft {
  return {
    name: '通义万相',
    kind: 'dashscope-wan',
    baseURL: 'https://dashscope.aliyuncs.com',
    apiKey: 'sk-video-secret',
    ...overrides,
  }
}

describe('VideoProviderStore 视频服务注册表', () => {
  it('创建后首个服务自动激活，明文密钥不落元数据文件', () => {
    const store = new VideoProviderStore(root)
    const created = store.create(draft())
    expect(store.list()).toHaveLength(1)
    expect(store.active()?.id).toBe(created.id)
    expect(created.hasApiKey).toBe(true)
    const registry = fs.readFileSync(path.join(root, 'video-providers.json'), 'utf8')
    expect(registry).not.toContain('sk-video-secret')
    expect(store.resolveSecret(created.id)).toBe('sk-video-secret')
  })

  it('缺少 API Key 时拒绝保存', () => {
    const store = new VideoProviderStore(root)
    expect(() => store.create(draft({ apiKey: undefined }))).toThrow(/API Key/)
  })

  it('更新密钥后缓存失效，停用当前服务会自动切换', () => {
    const store = new VideoProviderStore(root)
    const first = store.create(draft())
    const second = store.create(draft({ name: '火山 Seedance', kind: 'volcengine-seedance', baseURL: 'https://ark.cn-beijing.volces.com/api/v3', apiKey: 'ark-secret' }))
    store.setActive(first.id)
    expect(store.active()?.id).toBe(first.id)
    store.update(first.id, draft({ apiKey: 'sk-rotated' }))
    expect(store.resolveSecret(first.id)).toBe('sk-rotated')
    store.setEnabled(first.id, false)
    expect(store.active()?.id).toBe(second.id)
  })

  it('删除服务时同时删除密钥', () => {
    const store = new VideoProviderStore(root)
    const created = store.create(draft())
    store.remove(created.id)
    expect(store.list()).toHaveLength(0)
    expect(store.resolveSecret(created.id)).toBe('')
  })
})
