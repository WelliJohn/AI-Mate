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

export interface ProviderSettings {
  name: string
  baseURL: string
  model: string
  hasApiKey: boolean
  apiKeyEncrypted?: string
  temperature: number
  maxTokens: number
}

export interface AiMateCloudSettings {
  serverUrl: string
  username: string
  nickName?: string
  tokenEncrypted?: string
  apiKeyId?: number
  loggedInAt?: number
  models?: AiMateModel[]
}

export interface AiMateModel {
  modelId: number
  modelName: string
  displayName: string
  provider: string
  freeFlag: number
  inputPrice: number
  outputPrice: number
  maxTokens: number
  visionFlag: number
  status: number
}

export interface AiMateLoginInput {
  serverUrl?: string
  username: string
  password: string
}

export interface AiMateRegisterInput extends AiMateLoginInput {
  nickName?: string
}

export interface AiMateCloudResult {
  settings: AppSettings
  models: AiMateModel[]
  /** True when a registration created the account during this flow. */
  newUser?: boolean
  giftCredits?: number
}

export interface AiMateUser {
  userId: number
  userName: string
  nickName: string
  email?: string
  phonenumber?: string
  avatar?: string
  createTime?: string
}

export interface CreditAccount {
  userId?: number
  balance: number
  frozenBalance: number
  totalGranted: number
  totalConsumed: number
  version?: number
}

export interface CreditPackage {
  id: number
  userId?: number
  sourceType?: string
  sourceNo?: string
  totalAmount: number
  remainingAmount: number
  frozenAmount?: number
  consumedAmount?: number
  expiredAmount?: number
  status?: number
  remark?: string
  expireTime?: string
  createTime?: string
}

export interface ShopProduct {
  id: number
  productCode: string
  productName: string
  description?: string
  credits: number
  validityDays: number
  priceCents: number
  status: number
  sort: number
  createTime?: string
  updateTime?: string
}

export interface ShopProductsResult {
  demoPaymentEnabled: boolean
  products: ShopProduct[]
}

export interface ShopOrder {
  orderNo: string
  userId?: number
  userName?: string
  productCode?: string
  productName: string
  credits: number
  validityDays: number
  amountCents: number
  status: 0 | 1 | 2
  payChannel?: string
  paymentReference?: string
  creditPackageId?: number
  createTime?: string
  paidTime?: string
  grantTime?: string
  cancelTime?: string
}

export interface TrialApplicationInput {
  companyName: string
  contactName: string
  phone: string
  email?: string
  useCase?: string
}

export interface TrialApplication extends TrialApplicationInput {
  id: number
  applicationNo: string
  userId?: number
  userName?: string
  status: 0 | 1 | 2
  grantCredits?: number
  validityDays?: number
  creditPackageId?: number
  reviewRemark?: string
  reviewTime?: string
  createTime?: string
}

export interface AccountOverview {
  user: AiMateUser
  credit: CreditAccount
  packages: CreditPackage[]
  shop: ShopProductsResult
  orders: ShopOrder[]
  trial: TrialApplication | null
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
  provider: ProviderSettings
  cloud: AiMateCloudSettings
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

export interface Activity {
  id: string
  runId: string
  label: string
  detail?: string
  kind: 'plan' | 'tool' | 'agent' | 'system'
  status: 'running' | 'completed' | 'failed'
  agentId?: AgentId
  createdAt: number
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
}

// ===== 云文档 / 知识库（对接 ai-mate-knowledge-base）=====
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
  /** 命中的正文片段（高亮标记由前端处理）。 */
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

// ===== 客户端应用自更新（统一 /app-update 接口）=====
export type AppUpdatePhase =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'unavailable'
  | 'error'

export interface AppUpdateProgress {
  percent: number
  bytesPerSecond: number
  total: number
  transferred: number
}

/** 与后端 AppUpdateCheckVo 对应的检查更新结果。 */
export interface AppUpdateInfo {
  hasUpdate: boolean
  platform: string
  arch: string
  currentVersion: string
  latestVersion?: string
  buildNumber?: number
  title?: string
  releaseNotes?: string
  fileName?: string
  fileSize?: number
  sha256?: string
  contentType?: string
  downloadUrl?: string
  forceUpdate: number
  publishedAt?: string
}

export interface AppUpdateState {
  phase: AppUpdatePhase
  currentVersion: string
  latestVersion?: string
  releaseNotes?: string
  forceUpdate: boolean
  progress: AppUpdateProgress
  checkedAt?: number
  downloadedAt?: number
  downloadedFile?: string
  message?: string
  revision: number
}

export type AppUpdateEvent = { type: 'state'; state: AppUpdateState }

export interface DesktopAPI {
  getBootstrap(): Promise<BootstrapData>
  createSession(mode: AgentMode): Promise<Session>
  deleteSession(id: string): Promise<void>
  closeSession(id: string): Promise<Session | undefined>
  updateSession(id: string, patch: Partial<Pick<Session, 'title' | 'mode' | 'executionMode' | 'permissionMode' | 'workspace'>>): Promise<Session>
  sendMessage(sessionId: string, input: string, attachments?: Attachment[], skillIds?: string[]): Promise<void>
  regenerateMessage(sessionId: string, messageId: string): Promise<Session>
  selectFiles(sessionId: string): Promise<Attachment[]>
  cancelRun(sessionId: string): Promise<void>
  respondPermission(id: string, decision: PermissionDecision): Promise<void>
  onPermissionRequest(callback: (request: PermissionPromptRequest) => void): () => void
  saveSettings(settings: AppSettings, apiKey?: string, emailPassword?: string): Promise<AppSettings>
  loginAiMate(input: AiMateLoginInput): Promise<AiMateCloudResult>
  registerAiMate(input: AiMateRegisterInput): Promise<AiMateCloudResult>
  logoutAiMate(): Promise<AppSettings>
  syncAiMateModels(): Promise<AiMateCloudResult>
  getAccountOverview(): Promise<AccountOverview>
  createShopOrder(productId: number, requestId?: string): Promise<ShopOrder>
  demoPayShopOrder(orderNo: string): Promise<ShopOrder>
  cancelShopOrder(orderNo: string): Promise<ShopOrder>
  applyForTrial(input: TrialApplicationInput): Promise<TrialApplication>
  testModel(provider: ProviderSettings, apiKey?: string): Promise<ModelTestResult>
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
  listSkillHub(params: SkillHubQuery): Promise<SkillHubListResult>
  installSkillHubSkill(slug: string): Promise<SkillDefinition>
  checkSkillHubUpdates(): Promise<SkillHubUpdateCheckResult>
  updateSkillHubSkill(slug: string): Promise<SkillDefinition[]>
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
  setCredentialExpiry(reference: CredentialReference, expiresAt?: number): Promise<CredentialState[]>
  exportAudit(): Promise<string | null>
  listCloudDocFolders(): Promise<CloudDocFolder[]>
  listCloudDocDocuments(query: CloudDocQuery): Promise<CloudDocPage<CloudDocDocument>>
  readCloudDocContent(documentId: number): Promise<CloudDocContentResult>
  readCloudDocExtractedText(documentId: number): Promise<CloudDocContentResult>
  downloadCloudDoc(documentId: number, filename: string): Promise<string>
  uploadCloudDocs(input: { folderId: number; paths: string[] }): Promise<CloudDocUploadResult>
  moveCloudDoc(documentId: number, folderId: number): Promise<void>
  deleteCloudDoc(documentId: number): Promise<void>
  createCloudDocFolder(input: { parentId: number | null; name: string }): Promise<CloudDocFolder>
  renameCloudDocFolder(input: { id: number; name: string }): Promise<CloudDocFolder>
  deleteCloudDocFolder(id: number): Promise<void>
  pickCloudDocFiles(): Promise<string[]>
  openCloudDocSaved(filePath: string, reveal?: boolean): Promise<void>
  addCloudDocReference(documentId: number, folderId: number): Promise<CloudDocReference>
  listCloudDocReferences(query: CloudDocQuery): Promise<CloudDocPage<CloudDocReference>>
  deleteCloudDocReference(referenceId: number): Promise<void>
  searchCloudDocContent(query: CloudDocSearchQuery): Promise<CloudDocSearchResult>
  onRunEvent(callback: (event: RunEvent) => void): () => void
  onCredentialEvent(callback: (states: CredentialState[]) => void): () => void
  getAppUpdateState(): Promise<AppUpdateState>
  checkForAppUpdates(manual: boolean): Promise<AppUpdateInfo>
  downloadAppUpdate(): Promise<void>
  installAppUpdate(): Promise<void>
  onUpdateEvent(callback: (event: AppUpdateEvent) => void): () => void
  // 社区版本地离线模式
  offline: OfflineDesktopApi
  onOfflineHealth(callback: (health: OfflineHealthState) => void): () => void
}

/** 暴露给渲染进程的离线模式能力（与主进程 offline-ipc 通道一一对应）。 */
export interface OfflineDesktopApi {
  health(): Promise<OfflineHealthState>
  probe(): Promise<OfflineHealthState>
  getSettings(): Promise<OfflineSettingsState>
  updateSettings(patch: Partial<OfflineSettingsState>): Promise<OfflineSettingsState>
  pullModel(model: string): Promise<OfflineHealthState>
  listDocuments(): Promise<OfflineDocumentState[]>
  ingestDocument(input: { name: string; text: string; tags?: string[] }): Promise<OfflineDocumentState>
  removeDocument(documentId: string): Promise<boolean>
  retrieve(input: { query: string; documentIds: string[]; topK?: number }): Promise<OfflineRetrievalResult>
}

export type OfflineRuntimeModeState = 'cloud' | 'offline' | 'auto'
export type OfflineCapabilityTierState = 'full' | 'local-llm' | 'local-cpu' | 'restricted'

export interface OfflineOllamaConfigState {
  baseUrl: string
  chatModel: string
  embedModel?: string
  timeoutMs: number
}

export interface OfflineSettingsState {
  mode: OfflineRuntimeModeState
  ollama: OfflineOllamaConfigState
  healthIntervalMs: number
  allowLocalWriteTools: boolean
}

export interface OfflineHealthState {
  mode: OfflineRuntimeModeState
  tier: OfflineCapabilityTierState
  ollamaReachable: boolean
  ollamaModels: string[]
  embedModelAvailable: boolean
  documentCount: number
  chunkCount: number
  cloudReachableAt?: number
  checkedAt: number
}

export interface OfflineDocumentState {
  id: string
  name: string
  ext: string
  size: number
  createdAt: number
  chunkCount: number
  tags: string[]
}

export interface OfflineRetrievalResult {
  result: {
    query: string
    hits: unknown[]
    timings: { embedMs: number; searchMs: number; totalMs: number }
    degradedEmbedding: boolean
  }
  prompt: string
  citations: Array<{ index: number; documentId: string; name?: string; headingPath: string[] }>
}

declare global {
  interface Window {
    desktop: DesktopAPI
  }
}
