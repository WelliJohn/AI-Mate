import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AppSettings, AppUpdateEvent, CredentialState, DesktopAPI, McpServerConfig, PermissionPromptRequest, RunEvent, SkillHubQuery, Workflow } from '../shared/types'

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
  saveSettings: (settings: AppSettings, apiKey?: string, emailPassword?: string) => ipcRenderer.invoke('settings:save', settings, apiKey, emailPassword),
  loginAiMate: (input) => ipcRenderer.invoke('ai-mate:login', input),
  registerAiMate: (input) => ipcRenderer.invoke('ai-mate:register', input),
  logoutAiMate: () => ipcRenderer.invoke('ai-mate:logout'),
  syncAiMateModels: () => ipcRenderer.invoke('ai-mate:models'),
  getAccountOverview: () => ipcRenderer.invoke('account:overview'),
  createShopOrder: (productId, requestId) => ipcRenderer.invoke('shop:order:create', productId, requestId),
  demoPayShopOrder: (orderNo) => ipcRenderer.invoke('shop:order:demo-pay', orderNo),
  cancelShopOrder: (orderNo) => ipcRenderer.invoke('shop:order:cancel', orderNo),
  applyForTrial: (input) => ipcRenderer.invoke('trial:apply', input),
  testModel: (provider, apiKey?: string) => ipcRenderer.invoke('model:test', provider, apiKey),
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
  listSkillHub: (query: SkillHubQuery) => ipcRenderer.invoke('skillhub:list', query),
  installSkillHubSkill: (slug: string) => ipcRenderer.invoke('skillhub:install', slug),
  checkSkillHubUpdates: () => ipcRenderer.invoke('skillhub:check-updates'),
  updateSkillHubSkill: (slug: string) => ipcRenderer.invoke('skillhub:update', slug),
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
  setCredentialExpiry: (reference, expiresAt) => ipcRenderer.invoke('credentials:set-expiry', reference, expiresAt),
  exportAudit: () => ipcRenderer.invoke('audit:export'),
  listCloudDocFolders: () => ipcRenderer.invoke('clouddoc:folders'),
  listCloudDocDocuments: (query) => ipcRenderer.invoke('clouddoc:documents', query),
  readCloudDocContent: (documentId) => ipcRenderer.invoke('clouddoc:content', documentId),
  readCloudDocExtractedText: (documentId) => ipcRenderer.invoke('clouddoc:extracted-text', documentId),
  downloadCloudDoc: (documentId, filename) => ipcRenderer.invoke('clouddoc:download', documentId, filename),
  uploadCloudDocs: (input) => ipcRenderer.invoke('clouddoc:upload', input),
  moveCloudDoc: (documentId, folderId) => ipcRenderer.invoke('clouddoc:move', documentId, folderId),
  deleteCloudDoc: (documentId) => ipcRenderer.invoke('clouddoc:delete', documentId),
  createCloudDocFolder: (input) => ipcRenderer.invoke('clouddoc:folder:create', input),
  renameCloudDocFolder: (input) => ipcRenderer.invoke('clouddoc:folder:rename', input),
  deleteCloudDocFolder: (id) => ipcRenderer.invoke('clouddoc:folder:delete', id),
  pickCloudDocFiles: () => ipcRenderer.invoke('clouddoc:pick-files'),
  openCloudDocSaved: (filePath, reveal) => ipcRenderer.invoke('clouddoc:open-saved', filePath, reveal),
  addCloudDocReference: (documentId, folderId) => ipcRenderer.invoke('clouddoc:reference:add', documentId, folderId),
  listCloudDocReferences: (query) => ipcRenderer.invoke('clouddoc:reference:list', query),
  deleteCloudDocReference: (referenceId) => ipcRenderer.invoke('clouddoc:reference:delete', referenceId),
  searchCloudDocContent: (query) => ipcRenderer.invoke('clouddoc:search', query),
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
  getAppUpdateState: () => ipcRenderer.invoke('app:update-state'),
  checkForAppUpdates: (manual: boolean) => ipcRenderer.invoke('app:update-check', manual),
  downloadAppUpdate: () => ipcRenderer.invoke('app:update-download'),
  installAppUpdate: () => ipcRenderer.invoke('app:update-install'),
  onUpdateEvent: (callback: (event: AppUpdateEvent) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: AppUpdateEvent) => callback(payload)
    ipcRenderer.on('app:update-event', listener)
    return () => ipcRenderer.removeListener('app:update-event', listener)
  },
  offline: {
    health: () => ipcRenderer.invoke('offline:health'),
    probe: () => ipcRenderer.invoke('offline:probe'),
    getSettings: () => ipcRenderer.invoke('offline:settings:get'),
    updateSettings: (patch) => ipcRenderer.invoke('offline:settings:update', patch),
    pullModel: (model: string) => ipcRenderer.invoke('offline:model:pull', model),
    listDocuments: () => ipcRenderer.invoke('offline:kb:list'),
    ingestDocument: (input) => ipcRenderer.invoke('offline:kb:ingest', input),
    removeDocument: (documentId: string) => ipcRenderer.invoke('offline:kb:remove', documentId),
    retrieve: (input) => ipcRenderer.invoke('offline:kb:retrieve', input),
  },
  onOfflineHealth: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: import('../shared/types').OfflineHealthState) => callback(payload)
    ipcRenderer.on('offline:health', listener)
    return () => ipcRenderer.removeListener('offline:health', listener)
  },
}

contextBridge.exposeInMainWorld('desktop', api)
