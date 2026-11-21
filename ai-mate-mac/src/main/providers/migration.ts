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
import { encryptSecret, isEncryptionAvailable } from '../services/safe-vault'
import type { ProviderProfile, ProviderModel } from './types'
import type { ProviderStore } from './provider-store'

/**
 * 一次性迁移：把旧版本（云端网关 + 离线 Ollama）配置转换为 Provider 注册表。
 * - settings.json 的 provider（AI-Mate 网关，含加密 Key）→ kind=gateway profile
 * - offline-settings.json 的 Ollama → kind=ollama profile
 * 幂等：providers.json 已存在且非空时不重复迁移。
 */

interface LegacySettings {
  provider?: {
    name?: string
    baseURL?: string
    model?: string
    hasApiKey?: boolean
    apiKeyEncrypted?: string
    temperature?: number
    maxTokens?: number
  }
  cloud?: { serverUrl?: string }
}

interface LegacyOfflineSettings {
  ollama?: { baseUrl?: string; chatModel?: string }
}

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T
  } catch {
    return undefined
  }
}

function buildModel(id: string): ProviderModel {
  return { id, label: id, supportsToolCalls: true }
}

/**
 * 执行迁移。secretsVault 由 ProviderStore 内部使用，这里通过回调写入加密条目，
 * 避免迁移逻辑依赖 Vault 单例细节。
 */
export function migrateLegacyProviders(
  userData: string,
  store: ProviderStore,
  decryptLegacy: (encrypted: string, purpose: string) => string,
): { migrated: number } {
  if (store.list().length > 0) return { migrated: 0 }
  const now = Date.now()
  const profiles: ProviderProfile[] = []
  const secrets: Array<{ vaultKey: string; encrypted: string }> = []

  // 1) 旧云端网关配置
  const settings = readJson<LegacySettings>(path.join(userData, 'settings.json'))
  const legacyProvider = settings?.provider
  if (legacyProvider?.baseURL && legacyProvider.model) {
    const id = randomUUID()
    const profile: ProviderProfile = {
      id,
      name: legacyProvider.name || 'AI Mate 网关',
      kind: 'gateway',
      baseURL: legacyProvider.baseURL,
      hasApiKey: Boolean(legacyProvider.apiKeyEncrypted),
      models: [buildModel(legacyProvider.model)],
      activeModelId: legacyProvider.model,
      temperature: legacyProvider.temperature ?? 0.3,
      maxTokens: legacyProvider.maxTokens ?? 4096,
      createdAt: now,
      updatedAt: now,
    }
    profiles.push(profile)
    if (legacyProvider.apiKeyEncrypted && isEncryptionAvailable()) {
      try {
        // 用旧密文解出明文，再以新密钥箱条目重新加密（safeStorage 同一身份，加解密闭环）。
        const plain = decryptLegacy(legacyProvider.apiKeyEncrypted, '模型 API Key')
        if (plain) secrets.push({ vaultKey: `provider:${id}`, encrypted: encryptSecret(plain) })
      } catch {
        // 旧密文无法解密（签名/钥匙串变化）：保留 profile 但标记无 Key，用户在 UI 重填。
        profile.hasApiKey = false
      }
    }
  }

  // 2) 旧离线 Ollama 配置
  const offline = readJson<LegacyOfflineSettings>(path.join(userData, 'offline-settings.json'))
  const ollama = offline?.ollama
  if (ollama?.chatModel) {
    const baseUrl = (ollama.baseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '')
    const id = randomUUID()
    profiles.push({
      id,
      name: '本地 Ollama',
      kind: 'ollama',
      baseURL: `${baseUrl}/v1`,
      hasApiKey: false,
      models: [buildModel(ollama.chatModel)],
      activeModelId: ollama.chatModel,
      temperature: 0.3,
      maxTokens: 4096,
      createdAt: now + 1,
      updatedAt: now + 1,
    })
  }

  if (!profiles.length) return { migrated: 0 }
  for (const secret of secrets) store.putEncryptedSecret(secret.vaultKey, secret.encrypted)
  // 通过 store 的内部文件写入：用 create 会重新生成 id，因此这里直接落盘注册表。
  store.importMigrated(profiles, profiles[0].id)
  return { migrated: profiles.length }
}
