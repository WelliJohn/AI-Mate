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
  AsrProviderDraft,
  AsrProviderProfile,
  AsrProviderTemplate,
  AsrTestResult,
  BuildTrust,
  CredentialState,
  DesktopAPI,
  McpServerConfig,
  MeetingAudioPick,
  MeetingAudioUpload,
  MeetingDetail,
  MeetingMinutesPatch,
  MeetingRecord,
  MeetingStyle,
  ModelListResult,
  PermissionPromptRequest,
  ProviderDraft,
  ProviderFetchModelsInput,
  ProviderProfile,
  ProviderTemplate,
  ProviderTestInput,
  ProviderHealth,
  RunEvent,
  UpdateState,
  VideoGenerateInput,
  VideoProviderDraft,
  VideoProviderProfile,
  VideoProviderTemplate,
  VideoRecord,
  VideoTestResult,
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

// ===== 推送通道来源校验（sandbox preload 只能 require('electron')，故内联在此）=====
// 只允许订阅主进程白名单内的推送通道；事件通道与预期不一致时直接丢弃，
// 保证渲染层不会接收来路不明的通道消息。纯逻辑与 src/main/services/ipc-origin.ts 保持一致。
const PUSH_CHANNELS = ['permission:request', 'credential:event', 'agent:event', 'schedule:focus', 'app:update-state', 'menu:new-task', 'menu:about'] as const
type PushChannel = (typeof PUSH_CHANNELS)[number]

function subscribe<P>(channel: PushChannel, callback: (payload: P) => void): () => void {
  if (!PUSH_CHANNELS.includes(channel)) throw new Error(`拒绝订阅未知推送通道：${String(channel)}`)
  if (typeof callback !== 'function') throw new Error('推送通道回调必须是函数')
  const listener = (event: Electron.IpcRendererEvent, payload: P) => {
    // 来源校验：事件必须是对象且由本 preload 的 ipcRenderer 实例发出，拒绝伪造的推送事件。
    if (!event || typeof event !== 'object') return
    if (event.sender && event.sender !== ipcRenderer) return
    callback(payload)
  }
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: DesktopAPI = {
  getBootstrap: () => ipcRenderer.invoke('app:bootstrap'),
  createSession: (mode) => ipcRenderer.invoke('session:create', mode),
  deleteSession: (id) => ipcRenderer.invoke('session:delete', id),
  closeSession: (id) => ipcRenderer.invoke('session:close', id),
  exportSession: (id) => ipcRenderer.invoke('session:export', id),
  updateSession: (id, patch) => ipcRenderer.invoke('session:update', id, patch),
  sendMessage: (sessionId, input, attachments, skillIds) => ipcRenderer.invoke('agent:send', sessionId, input, attachments, skillIds),
  regenerateMessage: (sessionId, messageId) => ipcRenderer.invoke('agent:regenerate', sessionId, messageId),
  selectFiles: (sessionId) => ipcRenderer.invoke('dialog:files', sessionId),
  cancelRun: (sessionId) => ipcRenderer.invoke('agent:cancel', sessionId),
  respondPermission: (id, decision) => ipcRenderer.invoke('permission:respond', id, decision),
  onPermissionRequest: (callback) => subscribe<PermissionPromptRequest>('permission:request', callback),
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
  onRunEvent: (callback: (event: RunEvent) => void) => subscribe<RunEvent>('agent:event', callback),
  onCredentialEvent: (callback) => subscribe<CredentialState[]>('credential:event', callback),
  onScheduleFocus: (callback) => subscribe<void>('schedule:focus', callback),
  onMenuNewTask: (callback: () => void) => subscribe<void>('menu:new-task', callback),
  onMenuAbout: (callback: () => void) => subscribe<void>('menu:about', callback),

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

  // ===== 语音识别（ASR）服务注册表 =====
  asrTemplates: (): Promise<AsrProviderTemplate[]> => ipcRenderer.invoke('asr:templates'),
  listAsrProviders: (): Promise<AsrProviderProfile[]> => ipcRenderer.invoke('asr:list'),
  activeAsrProvider: (): Promise<AsrProviderProfile | undefined> => ipcRenderer.invoke('asr:active'),
  createAsrProvider: (draft: AsrProviderDraft): Promise<AsrProviderProfile> => ipcRenderer.invoke('asr:create', draft),
  updateAsrProvider: (id: string, draft: AsrProviderDraft): Promise<AsrProviderProfile> => ipcRenderer.invoke('asr:update', id, draft),
  deleteAsrProvider: (id: string) => ipcRenderer.invoke('asr:delete', id),
  setActiveAsrProvider: (id: string): Promise<AsrProviderProfile> => ipcRenderer.invoke('asr:set-active', id),
  setAsrProviderEnabled: (id: string, enabled: boolean): Promise<AsrProviderProfile> => ipcRenderer.invoke('asr:set-enabled', id, enabled),
  testAsrProvider: (input: AsrProviderDraft): Promise<AsrTestResult> => ipcRenderer.invoke('asr:test', input),
  fetchAsrModels: (input: AsrProviderDraft): Promise<ModelListResult> => ipcRenderer.invoke('asr:models', input),

  // ===== 文生视频（本地优先） =====
  videoTemplates: (): Promise<VideoProviderTemplate[]> => ipcRenderer.invoke('video:templates'),
  listVideoProviders: (): Promise<VideoProviderProfile[]> => ipcRenderer.invoke('video:providers:list'),
  activeVideoProvider: (): Promise<VideoProviderProfile | undefined> => ipcRenderer.invoke('video:providers:active'),
  createVideoProvider: (draft: VideoProviderDraft): Promise<VideoProviderProfile> => ipcRenderer.invoke('video:providers:create', draft),
  updateVideoProvider: (id: string, draft: VideoProviderDraft): Promise<VideoProviderProfile> => ipcRenderer.invoke('video:providers:update', id, draft),
  deleteVideoProvider: (id: string) => ipcRenderer.invoke('video:providers:delete', id),
  setActiveVideoProvider: (id: string): Promise<VideoProviderProfile> => ipcRenderer.invoke('video:providers:set-active', id),
  setVideoProviderEnabled: (id: string, enabled: boolean): Promise<VideoProviderProfile> => ipcRenderer.invoke('video:providers:set-enabled', id, enabled),
  testVideoProvider: (input: VideoProviderDraft): Promise<VideoTestResult> => ipcRenderer.invoke('video:providers:test', input),
  fetchVideoModels: (input: VideoProviderDraft): Promise<ModelListResult> => ipcRenderer.invoke('video:providers:models', input),
  listVideos: (): Promise<VideoRecord[]> => ipcRenderer.invoke('video:list'),
  getVideo: (id: number): Promise<VideoRecord> => ipcRenderer.invoke('video:get', id),
  submitVideo: (input: VideoGenerateInput): Promise<VideoRecord> => ipcRenderer.invoke('video:submit', input),
  retryVideo: (id: number): Promise<VideoRecord> => ipcRenderer.invoke('video:retry', id),
  renameVideo: (id: number, title: string): Promise<VideoRecord> => ipcRenderer.invoke('video:rename', id, title),
  deleteVideo: (id: number): Promise<void> => ipcRenderer.invoke('video:delete', id),
  getVideoFilePath: (id: number): Promise<string> => ipcRenderer.invoke('video:file-path', id),
  exportVideo: (id: number): Promise<string | null> => ipcRenderer.invoke('video:export', id),

  // ===== 会议纪要（本地优先） =====
  listMeetings: (keyword?: string): Promise<MeetingRecord[]> => ipcRenderer.invoke('meeting:list', keyword),
  getMeetingDetail: (id: number): Promise<MeetingDetail> => ipcRenderer.invoke('meeting:detail', id),
  uploadMeetingAudio: (input: MeetingAudioUpload): Promise<MeetingRecord> => ipcRenderer.invoke('meeting:upload-audio', input),
  pickMeetingAudioFile: (): Promise<MeetingAudioPick | null> => ipcRenderer.invoke('meeting:pick-audio'),
  retryMeeting: (id: number): Promise<MeetingRecord> => ipcRenderer.invoke('meeting:retry', id),
  renameMeeting: (id: number, title: string): Promise<MeetingRecord> => ipcRenderer.invoke('meeting:rename', id, title),
  deleteMeeting: (id: number): Promise<void> => ipcRenderer.invoke('meeting:delete', id),
  saveMeetingMinutes: (id: number, style: MeetingStyle, patch: MeetingMinutesPatch): Promise<MeetingDetail> => ipcRenderer.invoke('meeting:minutes-save', id, style, patch),
  exportMeetingMinutes: (id: number, style: MeetingStyle): Promise<string | null> => ipcRenderer.invoke('meeting:export', id, style),
  liveTranscribe: (wav: Uint8Array): Promise<string> => ipcRenderer.invoke('meeting:live-transcribe', wav),
  prepareMeetingMicrophone: (): Promise<boolean> => ipcRenderer.invoke('meeting:prepare-microphone'),

  // 应用内自动更新
  checkForUpdates: (): Promise<UpdateState> => ipcRenderer.invoke('app:check-update'),
  downloadUpdate: (): Promise<UpdateState> => ipcRenderer.invoke('app:download-update'),
  quitAndInstall: (): Promise<void> => ipcRenderer.invoke('app:quit-and-install'),
  onUpdateState: (callback: (state: UpdateState) => void) => subscribe<UpdateState>('app:update-state', callback),
  getBuildTrust: (): Promise<BuildTrust> => ipcRenderer.invoke('app:build-trust'),
  openReleasePage: (version?: string): Promise<void> => ipcRenderer.invoke('app:open-release-page', version),
}

contextBridge.exposeInMainWorld('desktop', api)
