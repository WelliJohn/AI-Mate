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

import { ProviderStore, initProviderVault } from '../src/main/providers/provider-store'
import { migrateLegacyProviders } from '../src/main/providers/migration'
import { decryptSecret, encryptSecret } from '../src/main/services/safe-vault'
import type { ProviderDraft } from '../src/shared/provider-types'

let root: string

beforeEach(() => {
  vi.clearAllMocks()
  isEncryptionAvailable.mockReturnValue(true)
  // 对称加解密 mock：base64 包裹明文，便于断言。
  encryptString.mockImplementation((plain: string) => Buffer.from(`enc:${plain}`))
  decryptString.mockImplementation((buf: Buffer) => Buffer.from(buf).toString('utf8').replace(/^enc:/, ''))
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aimate-provider-'))
  initProviderVault(root)
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

function draft(overrides: Partial<ProviderDraft> = {}): ProviderDraft {
  return {
    name: '我的百炼',
    kind: 'dashscope',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiKey: 'sk-test',
    models: [{ id: 'qwen-plus', label: 'qwen-plus' }],
    activeModelId: 'qwen-plus',
    ...overrides,
  }
}

describe('ProviderStore 注册表', () => {
  it('创建 provider 后可列出，首个自动成为激活项', () => {
    const store = new ProviderStore(root)
    const created = store.create(draft())
    expect(store.list()).toHaveLength(1)
    expect(store.activeId()).toBe(created.id)
    expect(created.hasApiKey).toBe(true)
    // providers.json 不出现明文 Key
    const raw = fs.readFileSync(path.join(root, 'providers.json'), 'utf8')
    expect(raw).not.toContain('sk-test')
    // 密文落在独立密钥箱文件（safeStorage 产出再 base64，故原文不出现明文）
    const secrets = fs.readFileSync(path.join(root, 'provider-secrets.json'), 'utf8')
    expect(secrets).not.toContain('sk-test')
    const decoded = Buffer.from(JSON.parse(secrets)[`provider:${created.id}`], 'base64').toString('utf8')
    expect(decoded).toBe('enc:sk-test')
  })

  it('解析出的明文 Key 与 settings 可供 ModelClient 使用', () => {
    const store = new ProviderStore(root)
    const created = store.create(draft())
    expect(store.resolveApiKey(created.id)).toBe('sk-test')
    const resolved = store.resolveActiveSettings()
    expect(resolved?.settings).toMatchObject({
      name: '我的百炼',
      baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      model: 'qwen-plus',
      hasApiKey: true,
    })
    expect(resolved?.apiKey).toBe('sk-test')
  })

  it('密钥无法解密时标记 keyInvalid，并保留 hasApiKey 供编辑页提示', () => {
    const store = new ProviderStore(root)
    const created = store.create(draft())
    decryptString.mockImplementation(() => { throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString') })
    const [profile] = store.list()
    expect(profile).toMatchObject({ id: created.id, hasApiKey: true, keyInvalid: true })
    expect(() => store.resolveApiKey(created.id)).toThrow(/模型 API Key/)
    expect(() => store.resolveActiveSettings()).toThrow(/模型 API Key/)
    // 重新提供明文 Key 后恢复
    store.update(created.id, draft({ id: created.id, apiKey: 'sk-new' }))
    decryptString.mockImplementation((buf: Buffer) => Buffer.from(buf).toString('utf8').replace(/^enc:/, ''))
    expect(store.list()[0]).toMatchObject({ hasApiKey: true, keyInvalid: false })
    expect(store.resolveApiKey(created.id)).toBe('sk-new')
  })

  it('Ollama 免 Key 也能创建并解析', () => {    const store = new ProviderStore(root)
    const ollama = store.create(draft({
      name: '本地 Ollama',
      kind: 'ollama',
      baseURL: 'http://127.0.0.1:11434/v1',
      apiKey: '',
      models: [{ id: 'qwen2.5:7b-instruct', label: 'qwen2.5' }],
      activeModelId: 'qwen2.5:7b-instruct',
    }))
    expect(ollama.hasApiKey).toBe(false)
    const resolved = store.resolveActiveSettings()
    expect(resolved?.apiKey).toBeUndefined()
    expect(resolved?.settings.model).toBe('qwen2.5:7b-instruct')
  })

  it('切换激活项与激活模型', () => {
    const store = new ProviderStore(root)
    const first = store.create(draft())
    const second = store.create(draft({ name: 'DeepSeek', kind: 'deepseek', baseURL: 'https://api.deepseek.com/v1', apiKey: 'sk-ds', models: [{ id: 'deepseek-chat', label: 'deepseek-chat' }, { id: 'deepseek-reasoner', label: 'r1' }], activeModelId: 'deepseek-chat' }))
    expect(store.activeId()).toBe(first.id)
    store.setActive(second.id)
    expect(store.activeId()).toBe(second.id)
    const updated = store.setActiveModel(second.id, 'deepseek-reasoner')
    expect(updated.activeModelId).toBe('deepseek-reasoner')
    expect(store.resolveActiveSettings()?.settings.model).toBe('deepseek-reasoner')
  })

  it('云端服务编辑时清空 Key 会被拒绝（强制保留鉴权）', () => {
    const store = new ProviderStore(root)
    const created = store.create(draft())
    expect(() => store.update(created.id, draft({ id: created.id, clearApiKey: true, apiKey: '' }))).toThrow(/API Key/)
    // 原 Key 仍然保留
    expect(store.resolveApiKey(created.id)).toBe('sk-test')
  })

  it('用新 Key 编辑会覆盖旧密钥箱条目', () => {
    const store = new ProviderStore(root)
    const created = store.create(draft())
    store.update(created.id, draft({ id: created.id, apiKey: 'sk-rotated' }))
    expect(store.resolveApiKey(created.id)).toBe('sk-rotated')
  })

  it('删除 provider 同时清除其 Key', () => {
    const store = new ProviderStore(root)
    const created = store.create(draft())
    const result = store.remove(created.id)
    expect(result.profiles).toHaveLength(0)
    expect(store.resolveApiKey(created.id)).toBeUndefined()
    expect(fs.readFileSync(path.join(root, 'provider-secrets.json'), 'utf8')).toBe('{}')
  })

  it('非法地址被拒绝', () => {
    const store = new ProviderStore(root)
    expect(() => store.create(draft({ baseURL: 'ftp://bad' }))).toThrow(/模型服务地址/)
  })

  it('云端服务缺少 Key 时拒绝保存', () => {
    const store = new ProviderStore(root)
    expect(() => store.create(draft({ apiKey: '' }))).toThrow(/API Key/)
  })
})

describe('旧配置迁移', () => {
  it('把旧 settings.json 网关与 offline Ollama 迁移为 provider', () => {
    // 旧版网关配置（含旧密文，safeStorage 同身份可解）
    const legacyEncrypted = encryptSecret('legacy-key')
    fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({
      provider: {
        name: 'AI Mate 网关',
        baseURL: 'http://localhost:8080/v1',
        model: 'qwen-plus',
        hasApiKey: true,
        apiKeyEncrypted: legacyEncrypted,
        temperature: 0.3,
        maxTokens: 4096,
      },
    }))
    fs.writeFileSync(path.join(root, 'offline-settings.json'), JSON.stringify({
      ollama: { baseUrl: 'http://127.0.0.1:11434', chatModel: 'qwen2.5:7b-instruct' },
    }))
    const store = new ProviderStore(root)
    const { migrated } = migrateLegacyProviders(root, store, decryptSecret)
    expect(migrated).toBe(2)
    const list = store.list()
    expect(list.map((p) => p.kind).sort()).toEqual(['gateway', 'ollama'])
    const gateway = list.find((p) => p.kind === 'gateway')!
    expect(gateway.baseURL).toBe('http://localhost:8080/v1')
    // 旧 Key 经重新加密后仍可还原
    expect(store.resolveApiKey(gateway.id)).toBe('legacy-key')
    // 幂等：再次迁移不重复
    expect(migrateLegacyProviders(root, store, decryptSecret).migrated).toBe(0)
  })

  it('无旧配置时迁移为空操作', () => {
    const store = new ProviderStore(root)
    expect(migrateLegacyProviders(root, store, decryptSecret).migrated).toBe(0)
    expect(store.list()).toHaveLength(0)
  })
})
