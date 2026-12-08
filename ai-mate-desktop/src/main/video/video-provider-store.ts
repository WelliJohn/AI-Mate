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
  videoTemplateFor,
  type VideoProviderDraft,
  type VideoProviderKind,
  type VideoProviderProfile,
} from '../../shared/video-types'
import { decryptSecret, encryptSecret, isEncryptionAvailable } from '../services/safe-vault'

const FILE = 'video-providers.json'
const VAULT_PREFIX = 'video:'

interface VideoRegistryFile {
  providers: VideoProviderProfile[]
  activeProviderId?: string
  schemaVersion: 1
}

interface SecretVault {
  get(key: string): string | undefined
  set(key: string, encrypted: string): void
  delete(key: string): void
}

function emptyRegistry(): VideoRegistryFile {
  return { providers: [], schemaVersion: 1 }
}

function defaultTimeout(): number {
  return 120
}

function createVault(root: string): SecretVault {
  const file = path.join(root, 'video-secrets.json')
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
  set: () => { throw new Error('视频生成密钥箱尚未初始化，请先调用 initVideoVault(root)') },
  delete: () => undefined,
}

let vaultGeneration = 0

export function initVideoVault(root: string): SecretVault {
  vault = createVault(root)
  vaultGeneration += 1
  return vault
}

export function videoVaultGeneration(): number {
  return vaultGeneration
}

/**
 * 视频生成服务注册表：元数据落 video-providers.json，API Key 经系统密钥箱
 * 加密后落 video-secrets.json。与模型 / ASR 注册表相互独立。
 */
export class VideoProviderStore {
  readonly root: string
  private cache: VideoRegistryFile | undefined
  private secretCache = new Map<string, { generation: number; value: string }>()

  constructor(root: string) {
    this.root = root
    fs.mkdirSync(root, { recursive: true })
    if (!fs.existsSync(this.file())) this.write(emptyRegistry())
  }

  private file(): string {
    return path.join(this.root, FILE)
  }

  private read(): VideoRegistryFile {
    if (this.cache) return structuredClone(this.cache)
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file(), 'utf8')) as VideoRegistryFile
      this.cache = parsed && Array.isArray(parsed.providers) ? parsed : emptyRegistry()
    } catch {
      this.cache = emptyRegistry()
    }
    return structuredClone(this.cache)
  }

  private write(value: VideoRegistryFile): VideoRegistryFile {
    const temporary = `${this.file()}.${process.pid}.tmp`
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 })
    fs.renameSync(temporary, this.file())
    this.cache = structuredClone(value)
    return structuredClone(value)
  }

  private vaultKey(id: string): string {
    return `${VAULT_PREFIX}${id}:key`
  }

  private readSecret(id: string): string | undefined {
    const encrypted = vault.get(this.vaultKey(id))
    if (!encrypted) return undefined
    return decryptSecret(encrypted, '视频生成 API Key') || undefined
  }

  private decorate(profile: VideoProviderProfile): VideoProviderProfile {
    const hasApiKey = Boolean(vault.get(this.vaultKey(profile.id)))
    let keyInvalid = false
    if (hasApiKey) {
      try { this.readSecret(profile.id) } catch { keyInvalid = true }
    }
    return { ...profile, hasApiKey, keyInvalid }
  }

  list(): VideoProviderProfile[] {
    return this.read().providers.map((profile) => this.decorate(profile))
  }

  get(id: string): VideoProviderProfile | undefined {
    const profile = this.read().providers.find((item) => item.id === id)
    return profile ? this.decorate(profile) : undefined
  }

  active(): VideoProviderProfile | undefined {
    const registry = this.read()
    if (registry.activeProviderId) {
      const found = registry.providers.find((item) => item.id === registry.activeProviderId)
      if (found && found.enabled) return this.decorate(found)
    }
    const fallback = registry.providers.find((item) => item.enabled)
    return fallback ? this.decorate(fallback) : undefined
  }

  setActive(id: string): VideoProviderProfile {
    const registry = this.read()
    const profile = registry.providers.find((item) => item.id === id)
    if (!profile) throw new Error('视频生成服务不存在或已删除')
    if (!profile.enabled) throw new Error('该视频生成服务已停用')
    registry.activeProviderId = id
    this.write(registry)
    return this.get(id)!
  }

  private validateBaseURL(baseURL: string): string {
    const trimmed = baseURL.trim().replace(/\/+$/, '')
    if (!/^https?:\/\//i.test(trimmed)) throw new Error('视频生成服务地址需以 http:// 或 https:// 开头')
    return trimmed
  }

  private assertRequirements(draft: VideoProviderDraft, existing?: VideoProviderProfile): void {
    const storedKey = existing ? Boolean(vault.get(this.vaultKey(existing.id))) : false
    const willHaveKey = draft.clearApiKey ? false : draft.apiKey?.trim() ? true : storedKey
    if (!willHaveKey && !draft.clearApiKey) throw new Error('视频生成服务必须配置 API Key')
  }

  create(draft: VideoProviderDraft): VideoProviderProfile {
    this.assertRequirements(draft)
    const registry = this.read()
    const template = videoTemplateFor(draft.kind)
    const now = Date.now()
    const profile: VideoProviderProfile = {
      id: randomUUID(),
      name: draft.name.trim() || template.name,
      kind: draft.kind,
      baseURL: this.validateBaseURL(draft.baseURL),
      model: draft.model?.trim() || template.model,
      hasApiKey: false,
      enabled: draft.enabled ?? true,
      timeoutSeconds: Math.max(30, Math.min(600, Number(draft.timeoutSeconds) || defaultTimeout())),
      createdAt: now,
      updatedAt: now,
    }
    this.persistSecret(profile.id, draft)
    registry.providers.push(profile)
    if (!registry.activeProviderId) registry.activeProviderId = profile.id
    this.write(registry)
    return this.get(profile.id)!
  }

  update(id: string, draft: VideoProviderDraft): VideoProviderProfile {
    const registry = this.read()
    const index = registry.providers.findIndex((item) => item.id === id)
    if (index < 0) throw new Error('视频生成服务不存在或已删除')
    const existing = registry.providers[index]
    this.assertRequirements(draft, existing)
    const next: VideoProviderProfile = {
      ...existing,
      name: draft.name.trim() || existing.name,
      kind: draft.kind,
      baseURL: this.validateBaseURL(draft.baseURL),
      model: draft.model?.trim() || existing.model,
      enabled: draft.enabled ?? existing.enabled,
      timeoutSeconds: Math.max(30, Math.min(600, Number(draft.timeoutSeconds) || existing.timeoutSeconds)),
      updatedAt: Date.now(),
    }
    if (draft.clearApiKey) this.deleteSecret(id)
    this.persistSecret(id, draft)
    registry.providers[index] = next
    this.write(registry)
    return this.get(id)!
  }

  setEnabled(id: string, enabled: boolean): VideoProviderProfile {
    const registry = this.read()
    const profile = registry.providers.find((item) => item.id === id)
    if (!profile) throw new Error('视频生成服务不存在或已删除')
    profile.enabled = enabled
    profile.updatedAt = Date.now()
    if (!enabled && registry.activeProviderId === id) {
      registry.activeProviderId = registry.providers.find((item) => item.id !== id && item.enabled)?.id
    }
    this.write(registry)
    return this.get(id)!
  }

  remove(id: string): { providers: VideoProviderProfile[]; active?: VideoProviderProfile } {
    const registry = this.read()
    const remaining = registry.providers.filter((item) => item.id !== id)
    this.deleteSecret(id)
    registry.providers = remaining
    if (registry.activeProviderId === id) registry.activeProviderId = remaining.find((item) => item.enabled)?.id
    this.write(registry)
    return { providers: remaining.map((profile) => this.decorate(profile)), active: this.active() }
  }

  private persistSecret(id: string, draft: VideoProviderDraft): void {
    const key = draft.apiKey?.trim()
    if (!key) return
    if (!isEncryptionAvailable()) throw new Error('系统密钥箱当前不可用，无法安全保存视频生成密钥')
    vault.set(this.vaultKey(id), encryptSecret(key))
    vaultGeneration += 1
  }

  private deleteSecret(id: string): void {
    vault.delete(this.vaultKey(id))
    vaultGeneration += 1
  }

  resolveSecret(id: string): string {
    const cached = this.secretCache.get(id)
    if (cached && cached.generation === vaultGeneration) return cached.value
    const value = this.readSecret(id) || ''
    this.secretCache.set(id, { generation: vaultGeneration, value })
    return value
  }

  resolveActive(): { profile: VideoProviderProfile; apiKey: string } | undefined {
    const profile = this.active()
    if (!profile) return undefined
    return { profile, apiKey: this.resolveSecret(profile.id) }
  }
}

export type { VideoProviderKind }
