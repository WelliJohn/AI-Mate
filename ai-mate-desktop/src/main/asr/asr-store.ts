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
import { randomUUID } from 'node:crypto'
import {
  asrKeyOptional,
  asrTemplateFor,
  type AsrProviderDraft,
  type AsrProviderKind,
  type AsrProviderProfile,
} from '../../shared/asr-types'
import { decryptSecret, encryptSecret, isEncryptionAvailable } from '../services/safe-vault'
import type { AsrSecret } from './types'

const FILE = 'asr-providers.json'
const VAULT_PREFIX = 'asr:'

interface AsrRegistryFile {
  providers: AsrProviderProfile[]
  activeProviderId?: string
  schemaVersion: 1
}

function emptyRegistry(): AsrRegistryFile {
  return { providers: [], schemaVersion: 1 }
}

function defaultTimeout(kind: AsrProviderKind): number {
  if (kind === 'xfyun') return 600
  if (kind === 'local-http') return 600
  return 180
}

/**
 * 语音识别服务注册表：元数据落 asr-providers.json，API Key / Secret 经系统密钥箱加密后
 * 落 asr-secrets.json。与模型 Provider 注册表相互独立，可同时保存多家 ASR 并切换。
 */
export class AsrStore {
  readonly root: string
  private cache: AsrRegistryFile | undefined
  private secretCache = new Map<string, { generation: number; value: AsrSecret }>()

  constructor(root: string) {
    this.root = root
    fs.mkdirSync(root, { recursive: true })
    if (!fs.existsSync(this.file())) this.write(emptyRegistry())
  }

  private file(): string {
    return path.join(this.root, FILE)
  }

  private read(): AsrRegistryFile {
    if (this.cache) return structuredClone(this.cache)
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file(), 'utf8')) as AsrRegistryFile
      this.cache = parsed && Array.isArray(parsed.providers) ? parsed : emptyRegistry()
    } catch {
      this.cache = emptyRegistry()
    }
    return structuredClone(this.cache)
  }

  private write(value: AsrRegistryFile): AsrRegistryFile {
    const temporary = `${this.file()}.${process.pid}.tmp`
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 })
    fs.renameSync(temporary, this.file())
    this.cache = structuredClone(value)
    return structuredClone(value)
  }

  private vaultKey(id: string, field: 'key' | 'secret'): string {
    return `${VAULT_PREFIX}${id}:${field}`
  }

  private readSecret(id: string, field: 'key' | 'secret'): string | undefined {
    const encrypted = vault.get(this.vaultKey(id, field))
    if (!encrypted) return undefined
    return decryptSecret(encrypted, field === 'key' ? '语音识别 API Key' : '语音识别 API Secret') || undefined
  }

  private decorate(profile: AsrProviderProfile): AsrProviderProfile {
    const hasApiKey = Boolean(vault.get(this.vaultKey(profile.id, 'key')))
    const hasApiSecret = Boolean(vault.get(this.vaultKey(profile.id, 'secret')))
    let keyInvalid = false
    if (hasApiKey) {
      try { this.readSecret(profile.id, 'key') } catch { keyInvalid = true }
    }
    if (!keyInvalid && hasApiSecret) {
      try { this.readSecret(profile.id, 'secret') } catch { keyInvalid = true }
    }
    return { ...profile, hasApiKey, hasApiSecret, keyInvalid }
  }

  list(): AsrProviderProfile[] {
    return this.read().providers.map((profile) => this.decorate(profile))
  }

  get(id: string): AsrProviderProfile | undefined {
    const profile = this.read().providers.find((item) => item.id === id)
    return profile ? this.decorate(profile) : undefined
  }

  activeId(): string | undefined {
    return this.read().activeProviderId
  }

  active(): AsrProviderProfile | undefined {
    const registry = this.read()
    if (registry.activeProviderId) {
      const found = registry.providers.find((item) => item.id === registry.activeProviderId)
      if (found && found.enabled) return this.decorate(found)
    }
    const fallback = registry.providers.find((item) => item.enabled)
    return fallback ? this.decorate(fallback) : undefined
  }

  setActive(id: string): AsrProviderProfile {
    const registry = this.read()
    const profile = registry.providers.find((item) => item.id === id)
    if (!profile) throw new Error('语音识别服务不存在或已删除')
    if (!profile.enabled) throw new Error('该语音识别服务已停用')
    registry.activeProviderId = id
    this.write(registry)
    return this.get(id)!
  }

  private validateBaseURL(kind: AsrProviderKind, baseURL: string): string {
    const trimmed = baseURL.trim().replace(/\/+$/, '')
    const pattern = kind === 'xfyun' ? /^wss?:\/\//i : /^https?:\/\//i
    if (!pattern.test(trimmed)) {
      throw new Error(kind === 'xfyun' ? '讯飞服务地址需以 wss:// 开头' : '语音识别服务地址需以 http:// 或 https:// 开头')
    }
    return trimmed
  }

  private assertRequirements(draft: AsrProviderDraft, existing?: AsrProviderProfile): void {
    const kind = draft.kind
    if (kind === 'volcengine' && !draft.appId?.trim()) throw new Error('火山引擎 ASR 需要填写 AppID')
    if (kind === 'xfyun' && !draft.appId?.trim()) throw new Error('讯飞 ASR 需要填写 AppID')
    if (kind === 'xfyun') {
      const storedSecret = existing ? Boolean(vault.get(this.vaultKey(existing.id, 'secret'))) : false
      const willHaveSecret = draft.clearApiSecret ? false : draft.apiSecret?.trim() ? true : storedSecret
      if (!willHaveSecret && !draft.clearApiSecret) throw new Error('讯飞 ASR 需要填写 APISecret')
    }
    if (asrKeyOptional(kind, draft.baseURL)) return
    // 落盘 profile 的 hasApiKey 初始为 false（读取时由 decorate 动态计算），校验需直接查密钥箱。
    const storedKey = existing ? Boolean(vault.get(this.vaultKey(existing.id, 'key'))) : false
    const willHaveKey = draft.clearApiKey ? false : draft.apiKey?.trim() ? true : storedKey
    // 显式清除密钥允许保存（服务随后不可用，界面会提示重新填写），新建/普通更新缺 Key 才拒绝。
    if (!willHaveKey && !draft.clearApiKey) throw new Error('该云端语音识别服务必须配置 API Key / Access Token')
  }

  create(draft: AsrProviderDraft): AsrProviderProfile {
    this.assertRequirements(draft)
    const registry = this.read()
    const template = asrTemplateFor(draft.kind)
    const now = Date.now()
    const profile: AsrProviderProfile = {
      id: randomUUID(),
      name: draft.name.trim() || template.name,
      kind: draft.kind,
      baseURL: this.validateBaseURL(draft.kind, draft.baseURL),
      model: draft.model?.trim() || template.model,
      language: draft.language?.trim() || template.language,
      appId: draft.appId?.trim() || undefined,
      resourceId: draft.resourceId?.trim() || (draft.kind === 'volcengine' ? 'volc.bigasr.auc_turbo' : undefined),
      hasApiKey: false,
      hasApiSecret: false,
      enabled: draft.enabled ?? true,
      timeoutSeconds: Math.max(30, Math.min(1800, Number(draft.timeoutSeconds) || defaultTimeout(draft.kind))),
      createdAt: now,
      updatedAt: now,
    }
    this.persistSecrets(profile.id, draft)
    registry.providers.push(profile)
    if (!registry.activeProviderId) registry.activeProviderId = profile.id
    this.write(registry)
    return this.get(profile.id)!
  }

  update(id: string, draft: AsrProviderDraft): AsrProviderProfile {
    const registry = this.read()
    const index = registry.providers.findIndex((item) => item.id === id)
    if (index < 0) throw new Error('语音识别服务不存在或已删除')
    const existing = registry.providers[index]
    this.assertRequirements(draft, existing)
    const next: AsrProviderProfile = {
      ...existing,
      name: draft.name.trim() || existing.name,
      kind: draft.kind,
      baseURL: this.validateBaseURL(draft.kind, draft.baseURL),
      model: draft.model?.trim() || existing.model,
      language: draft.language?.trim() || existing.language,
      appId: draft.appId?.trim() || undefined,
      resourceId: draft.resourceId?.trim() || (draft.kind === 'volcengine' ? existing.resourceId || 'volc.bigasr.auc_turbo' : undefined),
      enabled: draft.enabled ?? existing.enabled,
      timeoutSeconds: Math.max(30, Math.min(1800, Number(draft.timeoutSeconds) || existing.timeoutSeconds)),
      updatedAt: Date.now(),
    }
    if (draft.clearApiKey) this.deleteSecret(id, 'key')
    if (draft.clearApiSecret) this.deleteSecret(id, 'secret')
    this.persistSecrets(id, draft)
    registry.providers[index] = next
    this.write(registry)
    return this.get(id)!
  }

  setEnabled(id: string, enabled: boolean): AsrProviderProfile {
    const registry = this.read()
    const profile = registry.providers.find((item) => item.id === id)
    if (!profile) throw new Error('语音识别服务不存在或已删除')
    profile.enabled = enabled
    profile.updatedAt = Date.now()
    if (!enabled && registry.activeProviderId === id) {
      registry.activeProviderId = registry.providers.find((item) => item.id !== id && item.enabled)?.id
    }
    this.write(registry)
    return this.get(id)!
  }

  remove(id: string): { providers: AsrProviderProfile[]; active?: AsrProviderProfile } {
    const registry = this.read()
    const remaining = registry.providers.filter((item) => item.id !== id)
    this.deleteSecret(id, 'key')
    this.deleteSecret(id, 'secret')
    registry.providers = remaining
    if (registry.activeProviderId === id) registry.activeProviderId = remaining.find((item) => item.enabled)?.id
    this.write(registry)
    const active = this.active()
    return { providers: remaining.map((profile) => this.decorate(profile)), active }
  }

  private persistSecrets(id: string, draft: AsrProviderDraft): void {
    if (draft.apiKey?.trim()) this.writeSecret(id, 'key', draft.apiKey.trim())
    if (draft.apiSecret?.trim()) this.writeSecret(id, 'secret', draft.apiSecret.trim())
  }

  private writeSecret(id: string, field: 'key' | 'secret', value: string): void {
    if (!isEncryptionAvailable()) throw new Error('系统密钥箱当前不可用，无法安全保存语音识别密钥')
    vault.set(this.vaultKey(id, field), encryptSecret(value))
    vaultGeneration += 1
  }

  private deleteSecret(id: string, field: 'key' | 'secret'): void {
    vault.delete(this.vaultKey(id, field))
    vaultGeneration += 1
  }

  resolveSecret(id: string): AsrSecret {
    const cached = this.secretCache.get(id)
    if (cached && cached.generation === vaultGeneration) return { ...cached.value }
    const value: AsrSecret = {
      apiKey: this.readSecret(id, 'key'),
      apiSecret: this.readSecret(id, 'secret'),
    }
    this.secretCache.set(id, { generation: vaultGeneration, value })
    return { ...value }
  }

  resolveActive(): { profile: AsrProviderProfile; secret: AsrSecret } | undefined {
    const profile = this.active()
    if (!profile) return undefined
    return { profile, secret: this.resolveSecret(profile.id) }
  }
}

interface SecretVault {
  get(key: string): string | undefined
  set(key: string, encrypted: string): void
  delete(key: string): void
}

function createVault(root: string): SecretVault {
  const file = path.join(root, 'asr-secrets.json')
  let entries: Record<string, string> = {}
  try {
    entries = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string> : {}
  } catch {
    entries = {}
  }
  const persist = () => {
    const temporary = `${file}.${process.pid}.tmp`
    fs.writeFileSync(temporary, JSON.stringify(entries, null, 2), { mode: 0o600 })
    fs.renameSync(temporary, file)
  }
  return {
    get: (key) => entries[key],
    set: (key, encrypted) => { entries[key] = encrypted; persist() },
    delete: (key) => { if (key in entries) { delete entries[key]; persist() } },
  }
}

let vault: SecretVault = {
  get: () => undefined,
  set: () => { throw new Error('语音识别密钥箱尚未初始化，请先调用 initAsrVault(root)') },
  delete: () => undefined,
}

let vaultGeneration = 0

export function initAsrVault(root: string): SecretVault {
  vault = createVault(root)
  vaultGeneration += 1
  return vault
}

export function asrVaultGeneration(): number {
  return vaultGeneration
}
