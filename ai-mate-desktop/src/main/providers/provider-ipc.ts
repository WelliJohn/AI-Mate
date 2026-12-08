/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { ipcMain } from 'electron'
import type { ModelTestResult } from '../../shared/types'
import { PROVIDER_TEMPLATES, type ProviderDraft, type ProviderHealth, type ProviderProfile, type ProviderTemplate } from './types'
import { ProviderStore } from './provider-store'
import { fetchProviderModels, probeProfile, testProviderConnection } from './provider-service'

export interface ProviderIpcDeps {
  providers: ProviderStore
  audit: (entry: Record<string, unknown>) => void
}

/** 注册模型服务（Provider）相关 IPC，替代旧的云端登录/网关锁定通道。 */
export function registerProviderIpc(deps: ProviderIpcDeps): void {
  const { providers: store, audit } = deps

  ipcMain.handle('providers:templates', (): ProviderTemplate[] => PROVIDER_TEMPLATES)

  ipcMain.handle('providers:list', (): ProviderProfile[] => store.list())

  ipcMain.handle('providers:active', (): ProviderProfile | undefined => store.active())

  ipcMain.handle('providers:set-active', (_event, id: string): ProviderProfile => {
    const profile = store.setActive(id)
    audit({ action: 'provider.set-active', providerId: id, name: profile.name })
    return profile
  })

  ipcMain.handle('providers:set-active-model', (_event, providerId: string, modelId: string): ProviderProfile => {
    const profile = store.setActiveModel(providerId, modelId)
    audit({ action: 'provider.set-model', providerId, modelId })
    return profile
  })

  ipcMain.handle('providers:create', (_event, draft: ProviderDraft): ProviderProfile => {
    const profile = store.create(draft)
    audit({ action: 'provider.create', providerId: profile.id, kind: profile.kind })
    return profile
  })

  ipcMain.handle('providers:update', (_event, id: string, draft: ProviderDraft): ProviderProfile => {
    const profile = store.update(id, draft)
    audit({ action: 'provider.update', providerId: id, kind: profile.kind })
    return profile
  })

  ipcMain.handle('providers:delete', (_event, id: string): { profiles: ProviderProfile[]; active?: ProviderProfile } => {
    const result = store.remove(id)
    audit({ action: 'provider.delete', providerId: id })
    return result
  })

  ipcMain.handle('providers:test', async (_event, input: {
    name: string
    kind: ProviderProfile['kind']
    baseURL: string
    model: string
    apiKey?: string
  }): Promise<ModelTestResult> => testProviderConnection(input))

  ipcMain.handle('providers:fetch-models', async (_event, input: { providerId?: string; baseURL?: string; apiKey?: string }) => {
    // 已保存 profile：从密钥箱取 Key；草稿模式：用调用方临时传入的 Key。
    let baseURL = input.baseURL || ''
    let apiKey = input.apiKey
    if (input.providerId) {
      const profile = store.get(input.providerId)
      if (!profile) throw new Error('模型服务不存在或已删除')
      baseURL = profile.baseURL
      apiKey = store.resolveApiKey(profile.id)
    }
    return fetchProviderModels(baseURL, apiKey)
  })

  ipcMain.handle('providers:probe', async (_event, id: string): Promise<ProviderHealth> => {
    const profile = store.get(id)
    if (!profile) throw new Error('模型服务不存在或已删除')
    return probeProfile(profile, (pid) => store.resolveApiKey(pid))
  })
}
