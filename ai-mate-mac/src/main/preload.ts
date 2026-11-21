/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  AppSettings,
  CredentialState,
  DesktopAPI,
  McpServerConfig,
  PermissionPromptRequest,
  ProviderDraft,
  ProviderFetchModelsInput,
  ProviderProfile,
  ProviderTemplate,
  ProviderTestInput,
  ProviderHealth,
  RunEvent,
  UpdateState,
  Workflow,
} from '../shared/types'

// 暴露运行平台，供渲染层做平台级样式适配（不暴露完整 process 对象）。
// preload 可能在 <html> 元素创建前执行，需判空并在 DOMContentLoaded 时兜底写入。
function applyPlatformTag(): void {
  const root = document.documentElement
  if (root) root.dataset.platform = process.platform
  else window.addEventListener('DOMContentLoaded', () => {
    document.documentElement.dataset.platform = process.platform
  })
}
applyPlatformTag()

const api: DesktopAPI = {
  getBootstrap: () => ipcRenderer.invoke('app:bootstrap'),
  createSession: (mode) => ipcRenderer.invoke('session:create', mode),
  deleteSession: (id) => ipcRenderer.invoke('session:delete', id),
  closeSession: (id) => ipcRenderer.invoke('session:close', id),
  updateSession: (id, patch) => ipcRenderer.invoke('session:update', id, patch),
  sendMessage: (sessionId, input, attachments, skillIds) => ipcRenderer.invoke('agent:send', sessionId, input, attachments, skillIds),
  regenerateMessage: (sessionId, messageId) => ipcRenderer.invoke('agent:regenerate', sessionId, messageId),
  selectFiles: (sessionId) => ipcRenderer.invoke('dialog:files', sessionId),
  cancelRun: (sessionId) => ipcRenderer.invoke('agent:cancel', sessionId),
  respondPermission: (id, decision) => ipcRenderer.invoke('permission:respond', id, decision),
  onPermissionRequest: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: PermissionPromptRequest) => callback(payload)
    ipcRenderer.on('permission:request', listener)
    return () => ipcRenderer.removeListener('permission:request', listener)
  },
  saveSettings: (settings: AppSettings, emailPassword?: string) => ipcRenderer.invoke('settings:save', settings, emailPassword),
  testCurrentModel: () => ipcRenderer.invoke('model:test-current'),
  chooseDirectory: () => ipcRenderer.invoke('dialog:directory'),
  listFiles: (directory?: string) => ipcRenderer.invoke('file:list', directory),
  readFile: (path: string) => ipcRenderer.invoke('file:read', path),
  writeFile: (path: string, content: string) => ipcRenderer.invoke('file:write', path, content),
  openPath: (path: string) => ipcRenderer.invoke('file:open', path),
  showInFolder: (path: string) => ipcRenderer.invoke('file:reveal', path),
  saveWorkflow: (workflow: Partial<Workflow> & Pick<Workflow, 'name' | 'prompt'>) => ipcRenderer.invoke('workflow:save', workflow),
  deleteWorkflow: (id) => ipcRenderer.invoke('workflow:delete', id),
  runWorkflow: (id, sessionId, input) => ipcRenderer.invoke('workflow:run', id, sessionId, input),
  importSkill: (directory?: boolean) => ipcRenderer.invoke('skill:import', directory),
  toggleSkill: (id, enabled) => ipcRenderer.invoke('skill:toggle', id, enabled),
  organizeSkills: (ids, organization) => ipcRenderer.invoke('skill:organize', ids, organization),
  deleteSkill: (id) => ipcRenderer.invoke('skill:delete', id),
  restoreBuiltinSkills: () => ipcRenderer.invoke('skill:restore-builtins'),
  listSchedules: () => ipcRenderer.invoke('schedule:list'),
  saveSchedule: (task) => ipcRenderer.invoke('schedule:save', task),
  deleteSchedule: (id: string) => ipcRenderer.invoke('schedule:delete', id),
  toggleSchedule: (id: string, enabled: boolean) => ipcRenderer.invoke('schedule:toggle', id, enabled),
  runScheduleNow: (id: string) => ipcRenderer.invoke('schedule:run-now', id),
  testEmail: (settings, password?: string) => ipcRenderer.invoke('email:test', settings, password),
  testWebhook: (channel, webhook?: string, secret?: string) => ipcRenderer.invoke('webhook:test', channel, webhook, secret),
  getDroppedFilePath: (file) => webUtils.getPathForFile(file as File),
  importFiles: (sessionId, paths) => ipcRenderer.invoke('dialog:import-files', sessionId, paths),
  saveMcpServer: (server: McpServerConfig) => ipcRenderer.invoke('mcp:save', server),
  deleteMcpServer: (id) => ipcRenderer.invoke('mcp:delete', id),
  testMcpServer: (id) => ipcRenderer.invoke('mcp:test', id),
  testMcpDraft: (draft) => ipcRenderer.invoke('mcp:test-draft', draft),
  setCredentialExpiry: (reference, expiresAt) => ipcRenderer.invoke('credentials:set-expiry', reference, expiresAt),
  exportAudit: () => ipcRenderer.invoke('audit:export'),
  onRunEvent: (callback: (event: RunEvent) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: RunEvent) => callback(payload)
    ipcRenderer.on('agent:event', listener)
    return () => ipcRenderer.removeListener('agent:event', listener)
  },
  onCredentialEvent: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, states: CredentialState[]) => callback(states)
    ipcRenderer.on('credential:event', listener)
    return () => ipcRenderer.removeListener('credential:event', listener)
  },
  onScheduleFocus: (callback) => {
    const listener = () => callback()
    ipcRenderer.on('schedule:focus', listener)
    return () => ipcRenderer.removeListener('schedule:focus', listener)
  },

  // ===== 模型服务 Provider 注册表 =====
  providerTemplates: (): Promise<ProviderTemplate[]> => ipcRenderer.invoke('providers:templates'),
  listProviders: (): Promise<ProviderProfile[]> => ipcRenderer.invoke('providers:list'),
  activeProvider: (): Promise<ProviderProfile | undefined> => ipcRenderer.invoke('providers:active'),
  setActiveProvider: (id: string): Promise<ProviderProfile> => ipcRenderer.invoke('providers:set-active', id),
  setActiveModel: (providerId: string, modelId: string): Promise<ProviderProfile> => ipcRenderer.invoke('providers:set-active-model', providerId, modelId),
  createProvider: (draft: ProviderDraft): Promise<ProviderProfile> => ipcRenderer.invoke('providers:create', draft),
  updateProvider: (id: string, draft: ProviderDraft): Promise<ProviderProfile> => ipcRenderer.invoke('providers:update', id, draft),
  deleteProvider: (id: string) => ipcRenderer.invoke('providers:delete', id),
  testProvider: (input: ProviderTestInput) => ipcRenderer.invoke('providers:test', input),
  fetchProviderModels: (input: ProviderFetchModelsInput) => ipcRenderer.invoke('providers:fetch-models', input),
  probeProvider: (id: string): Promise<ProviderHealth> => ipcRenderer.invoke('providers:probe', id),

  // 应用内自动更新
  checkForUpdates: (): Promise<UpdateState> => ipcRenderer.invoke('app:check-update'),
  downloadUpdate: (): Promise<UpdateState> => ipcRenderer.invoke('app:download-update'),
  quitAndInstall: (): Promise<void> => ipcRenderer.invoke('app:quit-and-install'),
  onUpdateState: (callback: (state: UpdateState) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: UpdateState): void => callback(state)
    ipcRenderer.on('app:update-state', listener)
    return () => ipcRenderer.removeListener('app:update-state', listener)
  },
}

contextBridge.exposeInMainWorld('desktop', api)
