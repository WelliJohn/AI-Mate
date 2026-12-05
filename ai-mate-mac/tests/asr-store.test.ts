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

import { AsrStore, initAsrVault } from '../src/main/asr/asr-store'
import type { AsrProviderDraft } from '../src/shared/asr-types'

let root: string

beforeEach(() => {
  vi.clearAllMocks()
  isEncryptionAvailable.mockReturnValue(true)
  encryptString.mockImplementation((plain: string) => Buffer.from(`enc:${plain}`))
  decryptString.mockImplementation((buf: Buffer) => Buffer.from(buf).toString('utf8').replace(/^enc:/, ''))
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aimate-asr-'))
  initAsrVault(root)
})

afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

function draft(overrides: Partial<AsrProviderDraft> = {}): AsrProviderDraft {
  return {
    name: '通义千问 ASR',
    kind: 'dashscope',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiKey: 'sk-secret',
    ...overrides,
  }
}

describe('AsrStore 语音识别注册表', () => {
  it('创建后首个服务自动激活，且明文密钥不落元数据文件', () => {
    const store = new AsrStore(root)
    const created = store.create(draft())
    expect(store.list()).toHaveLength(1)
    expect(store.activeId()).toBe(created.id)
    expect(created.hasApiKey).toBe(true)
    const registry = fs.readFileSync(path.join(root, 'asr-providers.json'), 'utf8')
    expect(registry).not.toContain('sk-secret')
    expect(store.resolveSecret(created.id).apiKey).toBe('sk-secret')
  })

  it('本地服务允许免 Key，云端服务缺少 Key 时拒绝保存', () => {
    const store = new AsrStore(root)
    const local = store.create(draft({ name: '本地', kind: 'local-http', baseURL: 'http://127.0.0.1:8000', apiKey: undefined }))
    expect(local.hasApiKey).toBe(false)
    expect(() => store.create(draft({ kind: 'volcengine', appId: 'app', apiKey: undefined }))).toThrow(/Access Token|API Key/)
  })

  it('讯飞强制要求 AppID 与 APISecret', () => {
    const store = new AsrStore(root)
    expect(() => store.create(draft({ kind: 'xfyun', baseURL: 'wss://iat-api.xfyun.cn/v2/iat' }))).toThrow(/AppID/)
    expect(() => store.create(draft({
      kind: 'xfyun',
      baseURL: 'wss://iat-api.xfyun.cn/v2/iat',
      appId: 'app',
      apiKey: 'key',
    }))).toThrow(/APISecret/)
    const created = store.create(draft({
      name: '讯飞',
      kind: 'xfyun',
      baseURL: 'wss://iat-api.xfyun.cn/v2/iat',
      appId: 'app',
      apiKey: 'key',
      apiSecret: 'secret',
    }))
    expect(created.hasApiSecret).toBe(true)
  })

  it('更新时空 Key 保持原密钥不变，clearApiKey 才真正清除', () => {
    const store = new AsrStore(root)
    const created = store.create(draft())
    store.update(created.id, draft({ id: created.id, name: '通义改名', apiKey: undefined }))
    expect(store.resolveSecret(created.id).apiKey).toBe('sk-secret')
    store.update(created.id, draft({ id: created.id, name: '通义改名', apiKey: undefined, clearApiKey: true }))
    expect(store.resolveSecret(created.id).apiKey).toBeUndefined()
    expect(store.get(created.id)?.hasApiKey).toBe(false)
  })

  it('删除激活服务后自动回退到其他启用服务', () => {
    const store = new AsrStore(root)
    const first = store.create(draft())
    const second = store.create(draft({ name: '火山', kind: 'volcengine', appId: 'app', apiKey: 'token', resourceId: 'volc.bigasr.auc_turbo' }))
    expect(store.activeId()).toBe(first.id)
    store.remove(first.id)
    expect(store.activeId()).toBe(second.id)
  })

  it('停用唯一激活项后不再返回激活服务', () => {
    const store = new AsrStore(root)
    const created = store.create(draft())
    store.setEnabled(created.id, false)
    expect(store.active()).toBeUndefined()
  })

  it('非法协议地址被拒绝', () => {
    const store = new AsrStore(root)
    expect(() => store.create(draft({ baseURL: 'ftp://bad' }))).toThrow(/http/)
    expect(() => store.create(draft({ kind: 'xfyun', baseURL: 'https://not-ws', appId: 'a', apiKey: 'k', apiSecret: 's' }))).toThrow(/wss/)
  })
})
