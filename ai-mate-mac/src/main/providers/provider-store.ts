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
import type { ProviderSettings } from '../../shared/types'
import { decryptSecret, encryptSecret, isEncryptionAvailable } from '../services/safe-vault'
import { isKeylessAllowed, type ProviderDraft, type ProviderProfile } from './types'

const FILE = 'providers.json'
const VAULT_PREFIX = 'provider:'

interface RegistryFile {
  profiles: ProviderProfile[]
  activeProviderId?: string
  /** 用于判断是否已做过旧版本配置迁移。 */
  schemaVersion: 1
}

/** 读取注册表时的兜底空结构。 */
function emptyRegistry(): RegistryFile {
  return { profiles: [], schemaVersion: 1 }
}

/**
 * Provider 注册表：管理多个 OpenAI 兼容服务，维护当前激活项。
 * 元数据落 providers.json（0600），API Key 仅经系统密钥箱加密保存。
 */
export class ProviderStore {
  readonly root: string
  private cache: RegistryFile | undefined

  constructor(root: string) {
    this.root = root
    fs.mkdirSync(root, { recursive: true })
    const target = this.file()
    if (!fs.existsSync(target)) this.write(emptyRegistry())
  }

  private file(): string {
    return path.join(this.root, FILE)
  }

  private read(): RegistryFile {
    if (this.cache) return structuredClone(this.cache)
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file(), 'utf8')) as RegistryFile
      this.cache = parsed && Array.isArray(parsed.profiles) ? parsed : emptyRegistry()
    } catch {
      this.cache = emptyRegistry()
    }
    return structuredClone(this.cache)
  }

  private write(value: RegistryFile): RegistryFile {
    const temporary = `${this.file()}.${process.pid}.tmp`
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 })
    fs.renameSync(temporary, this.file())
    this.cache = structuredClone(value)
    return structuredClone(value)
  }

  private vaultKey(id: string): string {
    return `${VAULT_PREFIX}${id}`
  }

  /**
   * 读取时补上运行时状态：密钥条目是否存在、是否可解密。
   * `keyInvalid` 不落盘，每次读取按当前系统密钥箱重新计算，签名变化后能立即暴露。
   */
  private decorate(profile: ProviderProfile): ProviderProfile {
    const encrypted = vault.get(this.vaultKey(profile.id))
    if (!encrypted) return { ...profile, hasApiKey: false, keyInvalid: false }
    let keyInvalid = false
    try {
      decryptSecret(encrypted, '模型 API Key')
    } catch {
      keyInvalid = true
    }
    return { ...profile, hasApiKey: true, keyInvalid }
  }

  list(): ProviderProfile[] {
    return this.read().profiles.map((profile) => this.decorate(profile))
  }

  get(id: string): ProviderProfile | undefined {
    const profile = this.read().profiles.find((item) => item.id === id)
    return profile ? this.decorate(profile) : undefined
  }

  activeId(): string | undefined {
    return this.read().activeProviderId
  }

  active(): ProviderProfile | undefined {
    const registry = this.read()
    if (registry.activeProviderId) {
      const found = registry.profiles.find((item) => item.id === registry.activeProviderId)
      if (found) return this.decorate(found)
    }
    const fallback = registry.profiles[0]
    return fallback ? this.decorate(fallback) : undefined
  }

  setActive(id: string): ProviderProfile {
    const registry = this.read()
    if (!registry.profiles.some((item) => item.id === id)) throw new Error('模型服务不存在或已删除')
    registry.activeProviderId = id
    this.write(registry)
    return this.get(id)!
  }

  private validateBaseURL(baseURL: string): string {
    const trimmed = baseURL.trim().replace(/\/+$/, '')
    if (!/^https?:\/\//.test(trimmed)) throw new Error('请填写有效的模型服务地址（http:// 或 https:// 开头）')
    return trimmed
  }

  /** 云端（非本机回环、非 Ollama）服务必须具备 Key：新建必填，编辑后也必须仍有 Key。 */
  private assertKeyRequirement(draft: ProviderDraft, existing?: ProviderProfile): void {
    if (isKeylessAllowed(draft.kind, draft.baseURL)) return
    const willHaveKey = draft.clearApiKey
      ? false
      : draft.apiKey?.trim()
        ? true
        : Boolean(existing?.hasApiKey)
    if (!willHaveKey) throw new Error('该云端模型服务必须配置 API Key；本地 Ollama / 本机网关可留空')
  }

  create(draft: ProviderDraft): ProviderProfile {
    this.assertKeyRequirement(draft)
    const registry = this.read()
    const now = Date.now()
    const profile: ProviderProfile = {
      id: randomUUID(),
      name: draft.name.trim() || '未命名模型服务',
      kind: draft.kind,
      baseURL: this.validateBaseURL(draft.baseURL),
      hasApiKey: false,
      models: draft.models,
      activeModelId: draft.activeModelId || draft.models[0]?.id,
      temperature: draft.temperature ?? 0.3,
      maxTokens: draft.maxTokens ?? 4096,
      timeoutSeconds: draft.timeoutSeconds,
      createdAt: now,
      updatedAt: now,
    }
    this.persistApiKey(profile.id, draft)
    profile.hasApiKey = this.hasVaultSecret(profile.id)
    registry.profiles.push(profile)
    if (!registry.activeProviderId) registry.activeProviderId = profile.id
    this.write(registry)
    return this.get(profile.id)!
  }

  update(id: string, draft: ProviderDraft): ProviderProfile {
    const registry = this.read()
    const index = registry.profiles.findIndex((item) => item.id === id)
    if (index < 0) throw new Error('模型服务不存在或已删除')
    const existing = registry.profiles[index]
    this.assertKeyRequirement(draft, existing)
    const next: ProviderProfile = {
      ...existing,
      name: draft.name.trim() || existing.name,
      kind: draft.kind,
      baseURL: this.validateBaseURL(draft.baseURL),
      models: draft.models.length ? draft.models : existing.models,
      activeModelId: draft.activeModelId || draft.models[0]?.id || existing.activeModelId,
      temperature: draft.temperature ?? existing.temperature,
      maxTokens: draft.maxTokens ?? existing.maxTokens,
      timeoutSeconds: draft.timeoutSeconds ?? existing.timeoutSeconds,
      updatedAt: Date.now(),
    }
    if (draft.clearApiKey) {
      this.deleteVaultSecret(id)
      next.hasApiKey = false
    } else {
      this.persistApiKey(id, draft)
      next.hasApiKey = this.hasVaultSecret(id)
    }
    registry.profiles[index] = next
    this.write(registry)
    return this.get(id)!
  }

  remove(id: string): { profiles: ProviderProfile[]; active?: ProviderProfile } {
    const registry = this.read()
    const remaining = registry.profiles.filter((item) => item.id !== id)
    this.deleteVaultSecret(id)
    registry.profiles = remaining
    if (registry.activeProviderId === id) registry.activeProviderId = remaining[0]?.id
    this.write(registry)
    return { profiles: remaining, active: remaining[0] }
  }

  /** 迁移专用：批量导入已构造好的 profile（含已加密密钥条目），并设置激活项。 */
  importMigrated(profiles: ProviderProfile[], activeId?: string): void {
    const registry = this.read()
    if (registry.profiles.length > 0) return
    registry.profiles = profiles
    registry.activeProviderId = activeId || profiles[0]?.id
    this.write(registry)
  }

  /** 迁移专用：以 vaultKey 直接写入已加密的密钥条目。 */
  putEncryptedSecret(vaultKey: string, encrypted: string): void {
    if (!vaultKey.startsWith('provider:')) throw new Error('非法的密钥条目名')
    vault.set(vaultKey, encrypted)
    vaultGeneration += 1
  }

  /** 切换某个 provider 下的当前模型。 */
  setActiveModel(providerId: string, modelId: string): ProviderProfile {
    const registry = this.read()
    const profile = registry.profiles.find((item) => item.id === providerId)
    if (!profile) throw new Error('模型服务不存在或已删除')
    if (!profile.models.some((model) => model.id === modelId)) throw new Error('该模型服务下不存在所选模型')
    profile.activeModelId = modelId
    profile.updatedAt = Date.now()
    this.write(registry)
    return this.get(providerId)!
  }

  // ----- 密钥箱 -----

  /**
   * 明文 Key 缓存：每次请求都去系统钥匙串解密（safeStorage）开销明显，
   * 且明文只在主进程内驻留、不经过渲染层。密钥箱写操作会推进 vaultGeneration，
   * 缓存带版本号，任何增删改都会自动失效。
   */
  private secretCache = new Map<string, { generation: number; value?: string }>()

  private hasVaultSecret(id: string): boolean {
    return Boolean(vault.get(this.vaultKey(id)))
  }

  private persistApiKey(id: string, draft: ProviderDraft): void {
    const key = draft.apiKey?.trim()
    if (!key) return
    if (!isEncryptionAvailable()) throw new Error('系统密钥箱当前不可用，无法安全保存 API Key')
    if (!isKeylessAllowed(draft.kind, draft.baseURL) && !key) {
      throw new Error('该云端模型服务必须配置 API Key')
    }
    vault.set(this.vaultKey(id), encryptSecret(key))
    vaultGeneration += 1
  }

  private deleteVaultSecret(id: string): void {
    vault.delete(this.vaultKey(id))
    vaultGeneration += 1
  }

  /** 取出明文 Key 供主进程构造 ModelClient；不经过渲染层。 */
  resolveApiKey(id: string): string | undefined {
    const cached = this.secretCache.get(id)
    if (cached && cached.generation === vaultGeneration) return cached.value
    const encrypted = vault.get(this.vaultKey(id))
    const value = encrypted ? decryptSecret(encrypted, '模型 API Key') || undefined : undefined
    this.secretCache.set(id, { generation: vaultGeneration, value })
    return value
  }

  /**
   * 把激活 profile 解析为现有 ModelClient 需要的 ProviderSettings。
   * 这是注册表与既有 Agent 管线之间唯一的接缝。
   */
  resolveActiveSettings(): { settings: ProviderSettings; apiKey?: string } | undefined {
    const profile = this.active()
    if (!profile) return undefined
    const model = profile.activeModelId || profile.models[0]?.id
    if (!model) return undefined
    const settings: ProviderSettings = {
      name: profile.name,
      baseURL: profile.baseURL,
      model,
      hasApiKey: profile.hasApiKey,
      temperature: profile.temperature,
      maxTokens: profile.maxTokens,
    }
    const apiKey = this.resolveApiKey(profile.id)
    return { settings, apiKey }
  }
}

/**
 * 轻量密钥条目存储（模块级单例）：safeStorage 只负责加解密，密文本身需要我们持久化。
 * 存于 userData/provider-secrets.json（0600），内容为 safeStorage 产出的密文，
 * 离开当前机器/账户的密钥箱即无法解密。必须在 app ready 后先 initProviderVault(root)。
 */
interface SecretVault {
  get(key: string): string | undefined
  set(key: string, encrypted: string): void
  delete(key: string): void
}

function createVault(root: string): SecretVault {
  const file = path.join(root, 'provider-secrets.json')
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
  set: () => { throw new Error('密钥箱尚未初始化，请先调用 initProviderVault(root)') },
  delete: () => undefined,
}

/**
 * 密钥箱代数：任何写操作（新增 / 更新 / 删除 / 重新初始化）都会自增，
 * ProviderStore 的明文 Key 缓存按代数失效，保证改密立即生效。
 */
let vaultGeneration = 0

/** 当前密钥箱代数（测试与诊断用）。 */
export function providerVaultGeneration(): number {
  return vaultGeneration
}

export function initProviderVault(root: string): SecretVault {
  vault = createVault(root)
  vaultGeneration += 1
  return vault
}
