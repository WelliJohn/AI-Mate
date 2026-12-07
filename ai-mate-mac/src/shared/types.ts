/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type {
  ProviderDraft,
  ProviderHealth,
  ProviderModel,
  ProviderProfile,
  ProviderTemplate,
} from './provider-types'
import type { DesktopPlatform } from './platform'
import type { ModelListResult } from './model-catalog'
import type {
  AsrProviderDraft,
  AsrProviderProfile,
  AsrProviderTemplate,
  AsrTestResult,
} from './asr-types'
import type {
  VideoGenerateInput,
  VideoProviderDraft,
  VideoProviderProfile,
  VideoProviderTemplate,
  VideoRecord,
  VideoTestResult,
} from './video-types'

export type {
  VideoAspectRatio,
  VideoGenerateInput,
  VideoProviderDraft,
  VideoProviderKind,
  VideoProviderProfile,
  VideoProviderTemplate,
  VideoRecord,
  VideoResolution,
  VideoTaskStatus,
  VideoTestResult,
} from './video-types'

export type {
  ProviderKind,
  ProviderModel,
  ProviderProfile,
  ProviderDraft,
  ProviderHealth,
  ProviderTemplate,
} from './provider-types'

export type { ModelListOption, ModelListResult } from './model-catalog'

export type AgentMode = 'chat' | 'agent' | 'team'
export type ExecutionMode = 'fast' | 'thinking' | 'max'
export type PermissionMode = 'ask' | 'full'
export type UiFontSize = 'standard' | 'large' | 'xlarge'
export type RunStatus = 'idle' | 'planning' | 'running' | 'completed' | 'failed' | 'cancelled'
export type PermissionDecision = 'once' | 'session' | 'deny'
export interface PermissionRequest {
  kind: 'folder' | 'operation'
  target: string
  operation: string
  detail: string
}
export interface PermissionPromptRequest extends PermissionRequest {
  id: string
}
export type CredentialKind = 'model' | 'email' | 'mcp'
export type CredentialStatus = 'unknown' | 'valid' | 'expired'
export type AgentId = 'coordinator' | 'researcher' | 'analyst' | 'writer' | 'developer' | 'reviewer'

export interface Attachment {
  id: string
  name: string
  path: string
  size: number
  extension: string
  createdAt: number
}

/** 会话运行期间暂存、待上一轮任务结束后自动发送的消息。 */
export interface PendingMessage {
  id: string
  input: string
  attachments: Attachment[]
  skillIds?: string[]
}

export interface ToolCallRecord {
  id: string
  name: string
  arguments: Record<string, unknown>
  result?: string
  status: 'running' | 'completed' | 'failed'
  startedAt: number
  duration?: number
}

export interface ModelRequestUsage {
  promptTokens?: number
  completionTokens?: number
  totalTokens?: number
  creditCost?: number
  quotedCreditCost?: number
  costCapped?: boolean
  usageSource?: 'reported' | 'estimated'
  invocationNo?: string
  freezeNo?: string
}

export interface MessageUsage {
  requestCount: number
  usageRequestCount: number
  meteredRequestCount: number
  estimatedTokenRequests: number
  promptTokens: number
  completionTokens: number
  totalTokens: number
  creditCost?: number
  quotedCreditCost?: number
  costCapped?: boolean
}

export interface Message {
  id: string
  sessionId: string
  role: 'user' | 'assistant' | 'agent'
  content: string
  reasoning?: string
  attachments?: Attachment[]
  agentId?: AgentId
  createdAt: number
  status?: 'streaming' | 'completed' | 'failed'
  /**
   * 流式输出阶段（仅 status === 'streaming' 时有意义）。
   * tool：模型仍在调用工具，content 是过程叙述，渲染层折叠进 TaskSteps 执行步骤，不在主回答区闪现；
   * answer：待确认的最终答复阶段；内容先缓冲，round_end 确认无工具调用后才连续流式展示在主回答区。
   */
  streamPhase?: 'tool' | 'answer'
  toolCalls?: ToolCallRecord[]
  /** Authoritative settled credits and token totals for this conversation turn. */
  usage?: MessageUsage
}

export interface Session {
  id: string
  title: string
  mode: AgentMode
  executionMode: ExecutionMode
  permissionMode?: PermissionMode
  workspace: string
  createdAt: number
  updatedAt: number
  messages: Message[]
  activityLog?: Activity[]
  subtasks?: Subtask[]
  status: RunStatus
}

/**
 * 激活模型服务的运行时镜像（由主进程 ProviderStore 从注册表解析后写入）。
 * Agent / 工具 / 定时任务等管线仍消费这个结构，保持与既有 ModelClient 接缝不变。
 * apiKeyEncrypted 不再使用：Key 统一存系统密钥箱 provider:<id> 条目，保留字段仅为旧配置兼容。
 */
export interface ProviderSettings {
  name: string
  baseURL: string
  model: string
  hasApiKey: boolean
  /** @deprecated 旧版本字段，新架构 Key 存 ProviderStore 密钥箱，迁移后不再写入。 */
  apiKeyEncrypted?: string
  temperature: number
  maxTokens: number
}

export interface ModelTestResult {
  success: boolean
  message: string
  provider: string
  model: string
  latency: number
  response?: string
}

export interface CredentialReference {
  kind: CredentialKind
  resourceId?: string
  name: string
}

export interface CredentialState extends CredentialReference {
  id: string
  status: CredentialStatus
  expiresAt?: number
  lastValidatedAt?: number
  reason?: string
  updatedAt: number
}

export interface AppSettings {
  /** 激活模型服务镜像；未配置任何 provider 时为占位（model 为空），渲染层引导用户配置。 */
  provider: ProviderSettings
  defaultWorkspace: string
  workspaceRoots: string[]
  concurrency: number
  maxSteps: number
  documentFontScale: number
  uiFontSize: UiFontSize
  debugLogging: boolean
  allowShell: boolean
  telemetry: boolean
  redactPII: boolean
  enabledAgents: AgentId[]
  email: EmailSettings
  dingtalk: WebhookNotificationSettings
  feishu: WebhookNotificationSettings
}

export interface EmailSettings {
  smtpHost: string
  smtpPort: number
  secure: boolean
  user: string
  hasPassword: boolean
  passwordEncrypted?: string
  from: string
  recipients: string[]
  testedAt?: number
}

export type NotificationChannel = 'email' | 'dingtalk' | 'feishu'
export type WebhookChannel = Exclude<NotificationChannel, 'email'>

export interface WebhookNotificationSettings {
  hasWebhook: boolean
  webhookEncrypted?: string
  hasSecret: boolean
  secretEncrypted?: string
  testedAt?: number
}

export interface NotificationTestResult {
  success: boolean
  message: string
  settings?: AppSettings
}

export interface ScheduledTask {
  id: string
  name: string
  prompt: string
  mode: AgentMode
  executionMode: ExecutionMode
  skillIds: string[]
  workspace: string
  timeHHmm: string
  enabled: boolean
  recipients: string[]
  notificationChannel?: NotificationChannel
  createdAt: number
  updatedAt: number
  lastRunAt?: number
  lastStatus?: 'completed' | 'failed'
  lastSummary?: string
}

export interface SkillDefinition {
  id: string
  name: string
  description: string
  category: '办公效率' | '文件处理' | '开发辅助' | '分析研究' | '自定义'
  version: string
  prompt: string
  tools: string[]
  enabled: boolean
  builtin: boolean
  resourcesPath?: string
  packageType?: 'file' | 'folder'
  customCategory?: string
  group?: string
  source?: string
  license?: string
  hubSlug?: string
  hubVersion?: string
  hubUpdatedAt?: number
  iconUrl?: string
}

export interface SkillHubUpdateInfo {
  slug: string
  name: string
  installedVersion: string
  latestVersion: string
  iconUrl?: string
  updatedAt: number
}

export interface SkillHubUpdateCheckResult {
  updates: SkillHubUpdateInfo[]
  checkedAt: number
  failed: number
}

export interface SkillHubItem {
  slug: string
  name: string
  description: string
  version: string
  category: string
  iconUrl?: string
  downloads: number
  stars: number
  score: number
  publisherName: string
  publisherVerified: boolean
  homepage?: string
  updatedAt: number
}

export interface SkillHubListResult {
  items: SkillHubItem[]
  total: number
  page: number
  pageSize: number
}

export interface SkillHubQuery {
  page?: number
  pageSize?: number
  keyword?: string
  category?: string
  sortBy?: 'score' | 'downloads' | 'trending' | 'updated_at'
}

export interface Workflow {
  id: string
  name: string
  description: string
  prompt: string
  mode: AgentMode
  skills: string[]
  createdAt: number
  updatedAt: number
  lastRunAt?: number
  runCount: number
}

export interface McpServerConfig {
  id: string
  name: string
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  enabled: boolean
  status?: 'connected' | 'disconnected' | 'error'
  toolCount?: number
  error?: string
}

/** 尚未保存的 MCP 草稿：用于「先测试、后保存」，id 可为空。 */
export type McpServerDraft = Omit<McpServerConfig, 'id' | 'status' | 'toolCount' | 'error'> & { id?: string }

/** MCP 连接测试结果（草稿或已保存连接通用）。 */
export interface McpTestResult {
  success: boolean
  toolCount: number
  message: string
}

export interface AgentDefinition {
  id: AgentId
  name: string
  role: string
  description: string
  color: string
  skills: string[]
}

export interface Subtask {
  id: string
  title: string
  description: string
  agentId: AgentId
  status: 'queued' | 'running' | 'completed' | 'failed'
  result?: string
}

export interface ToolCallTrace {
  /** 工具名 */
  tool: string
  /** 脱敏后的入参，结构化保留 */
  input: unknown
  /** 截断后的返回结果 */
  output?: string
  /** 执行耗时（毫秒） */
  durationMs?: number
}

export interface Activity {
  id: string
  runId: string
  label: string
  detail?: string
  kind: 'plan' | 'tool' | 'agent' | 'system'
  status: 'running' | 'completed' | 'failed'
  agentId?: AgentId
  createdAt: number
  /** 工具调用的结构化日志：工具名、入参、返回结果 */
  toolCall?: ToolCallTrace
}

export type RunEvent =
  | { type: 'status'; sessionId: string; runId: string; status: RunStatus }
  | { type: 'message'; sessionId: string; runId: string; message: Message }
  | { type: 'subtasks'; sessionId: string; runId: string; subtasks: Subtask[] }
  | { type: 'activity'; sessionId: string; runId: string; activity: Activity }
  | { type: 'done'; sessionId: string; runId: string; status: RunStatus; error?: string }

export interface FileEntry {
  name: string
  path: string
  type: 'file' | 'directory'
  size: number
  modifiedAt: number
}

export interface BootstrapData {
  sessions: Session[]
  settings: AppSettings
  skills: SkillDefinition[]
  workflows: Workflow[]
  mcpServers: McpServerConfig[]
  credentials: CredentialState[]
  agents: AgentDefinition[]
  defaultWorkspace: string
  version: string
  /** 当前运行平台，渲染层据此做文案与快捷键适配。 */
  platform: import('./platform').DesktopPlatform
  /** 当前平台是否提供内核级命令沙箱（macOS Seatbelt 为 true，Windows/Linux 为 false）。 */
  hasCommandSandbox: boolean
  /** 已配置的模型服务清单（不含明文 Key）。 */
  providers: ProviderProfile[]
  /** 当前激活的模型服务 id（无配置时为 undefined，渲染层引导用户新建）。 */
  activeProviderId?: string
}

export interface CloudDocFolder {
  id: number
  parentId: number | null
  name: string
  permission: 'READ' | 'WRITE' | 'MANAGE'
  ownerUserId?: number | null
  standardRoot?: boolean
  children: CloudDocFolder[]
}

export type CloudDocStatus = 'PROCESSING' | 'READY' | 'FAILED'

export interface CloudDocDocument {
  id: number
  folderId: number
  title: string
  originalFilename: string
  extension: string
  currentVersionId: number | null
  status: CloudDocStatus
  errorMessage: string | null
  fileSize: number
  pageCount: number | null
  chunkCount: number | null
  splitStrategy: 'RECURSIVE' | 'HEADING'
  tags: string[]
  createdByName: string
  createdAt: string
  updatedAt: string
}

export interface CloudDocPage<T> {
  content: T[]
  totalElements: number
  totalPages: number
  number: number
  size: number
}

export interface CloudDocQuery {
  folderId?: number | null
  keyword?: string
  page?: number
  size?: number
  /** 仅查询当前用户个人空间，不包含可读的国家标准库。 */
  personalOnly?: boolean
}

export interface CloudDocContentResult {
  text: string | null
  kind?: 'raw' | 'extracted'
  truncated?: boolean
}

export interface CloudDocUploadResult {
  uploaded: number
  failed: number
  failures: Array<{ path: string; message: string }>
}

export interface CloudDocReference {
  referenceId: number
  sourceDocumentId: number
  targetFolderId: number
  sourceFolderId: number
  referencedAt: string
  document: CloudDocDocument
}

/** 全文内容搜索命中的文档及高亮片段。 */
export interface CloudDocSearchHit {
  document: CloudDocDocument
  /** 命中的正文片段（已做关键词高亮标记由前端处理）。 */
  snippet: string | null
  sectionTitle: string | null
  pageStart: number | null
  pageEnd: number | null
  score: number | null
}

export interface CloudDocSearchResult {
  content: CloudDocSearchHit[]
  totalElements: number
  totalPages: number
  number: number
  size: number
}

export interface CloudDocSearchQuery {
  keyword: string
  folderId?: number | null
  page?: number
  size?: number
  personalOnly?: boolean
}

export type UpdateCheckStatus = 'up-to-date' | 'available' | 'unavailable' | 'error'
export type AppUpdatePhase = 'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'downloaded' | 'unavailable' | 'error'

export interface UpdateCheckResult {
  status: UpdateCheckStatus
  currentVersion: string
  latestVersion?: string
  releaseNotes?: string
  message?: string
}

export interface UpdateProgress {
  percent: number
  bytesPerSecond: number
  total: number
  transferred: number
}

/** 主进程保存的唯一更新状态；renderer 可在任意时刻恢复，避免错过启动阶段的推送。 */
export interface AppUpdateState {
  phase: AppUpdatePhase
  currentVersion: string
  latestVersion?: string
  releaseNotes?: string
  /** 强制更新：由统一 /app-update 接口下发，true 时渲染层弹窗不可关闭。 */
  forceUpdate?: boolean
  progress: UpdateProgress
  checkedAt?: number
  downloadedAt?: number
  message?: string
  /** ad-hoc（未签名）本机联调包：无法通过 macOS 签名校验自动安装，降级为手动 DMG 安装。 */
  adhocBuild?: boolean
  /** 手动安装的 DMG 下载直链，仅 adhocBuild 时下发。 */
  manualDmgUrl?: string
  revision: number
}

export type UpdateEvent = { type: 'state'; state: AppUpdateState }

/** 云端登录态失效通知：expired=本地 7 天有效期到期，unauthorized=服务端鉴权拒绝（401/403）。 */
export interface AuthSessionExpiredNotice {
  reason: 'expired' | 'unauthorized'
  message: string
  expiredAt: number
}

// ===================== 录音纪要助手（会议纪要） =====================
export type MeetingTaskStatus = 'pending' | 'asr_running' | 'asr_failed' | 'summarizing' | 'completed' | 'failed'
export type MeetingStyle = 'concise' | 'formal'
export type MeetingSourceType = 'mic' | 'upload'

export interface MeetingRecord {
  id: number
  title: string
  sourceType: MeetingSourceType
  fileName: string | null
  audioSize: number
  durationSeconds: number
  mimeType: string | null
  taskStatus: MeetingTaskStatus
  asrProvider: string
  errorMessage: string | null
  speakerCount: number
  createTime: string
  updateTime: string
}

export interface MeetingSegment {
  id: number
  meetingId: number
  segmentIndex: number
  speakerLabel: string
  startMs: number
  endMs: number
  content: string
}

export interface MeetingMinutes {
  id: number
  meetingId: number
  style: MeetingStyle
  summary: string
  viewpoints: string
  decisions: string
  todos: string
  openIssues: string
  fullMarkdown: string
  modelName: string | null
  edited: number
  updateTime: string
}

export interface MeetingDetail {
  meeting: MeetingRecord
  segments: MeetingSegment[]
  minutes: MeetingMinutes[]
}

export interface MeetingMinutesPatch {
  summary: string
  viewpoints: string
  decisions: string
  todos: string
  openIssues: string
}

export interface MeetingAudioUpload {
  title?: string
  sourceType: MeetingSourceType
  fileName: string
  data: Uint8Array
}

export interface MeetingAudioPick {
  fileName: string
  mimeType: string
  data: Uint8Array
}

/** 语音识别服务注册表（详见 shared/asr-types.ts）。 */
export type {
  AsrProviderDraft,
  AsrProviderKind,
  AsrProviderProfile,
  AsrProviderTemplate,
  AsrTestResult,
} from './asr-types'

/** 模型服务连通性测试入参（草稿态，Key 仅本次调用使用）。 */
export interface ProviderTestInput {
  name: string
  kind: ProviderProfile['kind']
  baseURL: string
  model: string
  apiKey?: string
}

/** 拉取上游 /models 清单的入参。 */
export interface ProviderFetchModelsInput {
  providerId?: string
  baseURL?: string
  apiKey?: string
}

export interface ProviderFetchModelsResult {
  models: ProviderModel[]
  supported: boolean
  message?: string
}

export interface DesktopAPI {
  getBootstrap(): Promise<BootstrapData>
  createSession(mode: AgentMode): Promise<Session>
  deleteSession(id: string): Promise<void>
  closeSession(id: string): Promise<Session | undefined>
  /** 将当前会话导出为 Markdown，返回保存路径；用户取消时返回 null。 */
  exportSession(id: string): Promise<string | null>
  updateSession(id: string, patch: Partial<Pick<Session, 'title' | 'mode' | 'executionMode' | 'permissionMode' | 'workspace'>>): Promise<Session>
  sendMessage(sessionId: string, input: string, attachments?: Attachment[], skillIds?: string[]): Promise<void>
  regenerateMessage(sessionId: string, messageId: string): Promise<Session>
  selectFiles(sessionId: string): Promise<Attachment[]>
  cancelRun(sessionId: string): Promise<void>
  respondPermission(id: string, decision: PermissionDecision): Promise<void>
  onPermissionRequest(callback: (request: PermissionPromptRequest) => void): () => void
  saveSettings(settings: AppSettings, emailPassword?: string): Promise<AppSettings>
  /** 检测当前激活模型服务的连通性，provider 与 Key 由主进程从注册表解析。 */
  testCurrentModel(): Promise<ModelTestResult>
  chooseDirectory(): Promise<string | null>
  listFiles(directory?: string): Promise<FileEntry[]>
  readFile(path: string): Promise<string>
  writeFile(path: string, content: string): Promise<void>
  openPath(path: string): Promise<void>
  showInFolder(path: string): Promise<void>
  saveWorkflow(workflow: Partial<Workflow> & Pick<Workflow, 'name' | 'prompt'>): Promise<Workflow>
  deleteWorkflow(id: string): Promise<void>
  runWorkflow(id: string, sessionId: string, input?: string): Promise<void>
  importSkill(directory?: boolean): Promise<SkillDefinition | null>
  toggleSkill(id: string, enabled: boolean): Promise<SkillDefinition[]>
  organizeSkills(ids: string[], organization: { customCategory?: string | null; group?: string | null }): Promise<SkillDefinition[]>
  deleteSkill(id: string): Promise<SkillDefinition[]>
  restoreBuiltinSkills(): Promise<SkillDefinition[]>
  listSchedules(): Promise<ScheduledTask[]>
  saveSchedule(task: Partial<ScheduledTask> & Pick<ScheduledTask, 'name' | 'prompt' | 'timeHHmm'>): Promise<ScheduledTask[]>
  deleteSchedule(id: string): Promise<ScheduledTask[]>
  toggleSchedule(id: string, enabled: boolean): Promise<ScheduledTask[]>
  runScheduleNow(id: string): Promise<{ success: boolean; message: string }>
  testEmail(settings: EmailSettings, password?: string): Promise<NotificationTestResult>
  testWebhook(channel: WebhookChannel, webhook?: string, secret?: string): Promise<NotificationTestResult>
  getDroppedFilePath(file: unknown): string
  importFiles(sessionId: string, paths: string[]): Promise<Attachment[]>
  saveMcpServer(server: McpServerConfig): Promise<McpServerConfig[]>
  deleteMcpServer(id: string): Promise<McpServerConfig[]>
  testMcpServer(id: string): Promise<McpServerConfig>
  testMcpDraft(draft: McpServerDraft): Promise<McpTestResult>
  setCredentialExpiry(reference: CredentialReference, expiresAt?: number): Promise<CredentialState[]>
  exportAudit(): Promise<string | null>
  onRunEvent(callback: (event: RunEvent) => void): () => void
  onCredentialEvent(callback: (states: CredentialState[]) => void): () => void
  /** 点击定时任务失败的系统通知后聚焦并跳转到定时任务页。 */
  onScheduleFocus(callback: () => void): () => void
  /** Windows/Linux 应用菜单：新建任务 / 关于（macOS 由原生菜单与渲染层快捷键处理）。 */
  onMenuNewTask(callback: () => void): () => void
  onMenuAbout(callback: () => void): () => void

  // ===== 模型服务 Provider 注册表（直连 / 网关双模式） =====
  providerTemplates(): Promise<ProviderTemplate[]>
  listProviders(): Promise<ProviderProfile[]>
  activeProvider(): Promise<ProviderProfile | undefined>
  setActiveProvider(id: string): Promise<ProviderProfile>
  setActiveModel(providerId: string, modelId: string): Promise<ProviderProfile>
  createProvider(draft: ProviderDraft): Promise<ProviderProfile>
  updateProvider(id: string, draft: ProviderDraft): Promise<ProviderProfile>
  deleteProvider(id: string): Promise<{ providers: ProviderProfile[]; active?: ProviderProfile }>
  testProvider(input: ProviderTestInput): Promise<ModelTestResult>
  fetchProviderModels(input: ProviderFetchModelsInput): Promise<ProviderFetchModelsResult>
  probeProvider(id: string): Promise<ProviderHealth>

  // ===== 语音识别（ASR）服务注册表 =====
  asrTemplates(): Promise<AsrProviderTemplate[]>
  listAsrProviders(): Promise<AsrProviderProfile[]>
  activeAsrProvider(): Promise<AsrProviderProfile | undefined>
  createAsrProvider(draft: AsrProviderDraft): Promise<AsrProviderProfile>
  updateAsrProvider(id: string, draft: AsrProviderDraft): Promise<AsrProviderProfile>
  deleteAsrProvider(id: string): Promise<{ providers: AsrProviderProfile[]; active?: AsrProviderProfile }>
  setActiveAsrProvider(id: string): Promise<AsrProviderProfile>
  setAsrProviderEnabled(id: string, enabled: boolean): Promise<AsrProviderProfile>
  testAsrProvider(input: AsrProviderDraft): Promise<AsrTestResult>
  fetchAsrModels(input: AsrProviderDraft): Promise<ModelListResult>

  // ===== 文生视频（本地优先：生成结果自动下载到本机） =====
  videoTemplates(): Promise<VideoProviderTemplate[]>
  listVideoProviders(): Promise<VideoProviderProfile[]>
  activeVideoProvider(): Promise<VideoProviderProfile | undefined>
  createVideoProvider(draft: VideoProviderDraft): Promise<VideoProviderProfile>
  updateVideoProvider(id: string, draft: VideoProviderDraft): Promise<VideoProviderProfile>
  deleteVideoProvider(id: string): Promise<{ providers: VideoProviderProfile[]; active?: VideoProviderProfile }>
  setActiveVideoProvider(id: string): Promise<VideoProviderProfile>
  setVideoProviderEnabled(id: string, enabled: boolean): Promise<VideoProviderProfile>
  testVideoProvider(input: VideoProviderDraft): Promise<VideoTestResult>
  fetchVideoModels(input: VideoProviderDraft): Promise<ModelListResult>
  listVideos(): Promise<VideoRecord[]>
  getVideo(id: number): Promise<VideoRecord>
  submitVideo(input: VideoGenerateInput): Promise<VideoRecord>
  retryVideo(id: number): Promise<VideoRecord>
  renameVideo(id: number, title: string): Promise<VideoRecord>
  deleteVideo(id: number): Promise<void>
  getVideoFilePath(id: number): Promise<string>
  exportVideo(id: number): Promise<string | null>

  // ===== 会议纪要（本地优先：音频与数据保存在本机） =====
  listMeetings(keyword?: string): Promise<MeetingRecord[]>
  getMeetingDetail(id: number): Promise<MeetingDetail>
  uploadMeetingAudio(input: MeetingAudioUpload): Promise<MeetingRecord>
  pickMeetingAudioFile(): Promise<MeetingAudioPick | null>
  retryMeeting(id: number): Promise<MeetingRecord>
  renameMeeting(id: number, title: string): Promise<MeetingRecord>
  deleteMeeting(id: number): Promise<void>
  saveMeetingMinutes(id: number, style: MeetingStyle, patch: MeetingMinutesPatch): Promise<MeetingDetail>
  exportMeetingMinutes(id: number, style: MeetingStyle): Promise<string | null>
  /** 录音停顿后的实时片段识别，返回纯文本。 */
  liveTranscribe(wav: Uint8Array): Promise<string>
  /** 系统麦克风授权（macOS 主动申请，Windows 检查系统隐私状态）；返回 false 时需引导用户到对应系统设置。 */
  prepareMeetingMicrophone(): Promise<boolean>

  // ===== 应用内自动更新（GitHub Releases） =====
  checkForUpdates(): Promise<UpdateState>
  downloadUpdate(): Promise<UpdateState>
  quitAndInstall(): Promise<void>
  onUpdateState(callback: (state: UpdateState) => void): () => void
  /** 当前构建的签名与更新能力；仅设置页/帮助页按需读取，避免启动时阻塞。 */
  getBuildTrust(): Promise<BuildTrust>
  /** 打开发布页（手动更新下载入口）。version 省略时跳转 latest。 */
  openReleasePage(version?: string): Promise<void>
}

/** 当前构建的签名状态：未签名 / ad-hoc 构建无法用 Squirrel.Mac 完成应用内安装。 */
export interface BuildTrust {
  platform: DesktopPlatform
  /** 是否带有效代码签名（macOS Developer ID / Windows Authenticode）。 */
  signed: boolean
  /** macOS 是否为 ad-hoc 签名。 */
  adhoc: boolean
  /** 是否只能手动下载安装包更新（未签名或 ad-hoc 的 macOS 构建）。 */
  manualUpdate: boolean
}

/** 应用内更新的状态快照，由主进程 electron-updater 驱动，渲染层只读展示。 */
export interface UpdateState {
  status: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error'
  message: string
  version?: string
  progress?: number
  /** auto=应用内下载安装；manual=只检查版本并引导到发布页下载（未签名预览版）。 */
  mode?: 'auto' | 'manual'
  /** 当前构建未签名（预览版标识）。 */
  unsigned?: boolean
  /** 新版本更新说明（来自 latest.yml / release notes）。 */
  releaseNotes?: string
  /** 手动更新时打开发布页的地址。 */
  downloadUrl?: string
}

declare global {
  interface Window {
    desktop: DesktopAPI
  }
}
