import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from 'electron'
import { AGENTS, isExecutionMode } from '../../shared/data'
import type { AgentMode, AppSettings, Attachment, CredentialReference, PermissionDecision, ProviderSettings, Session } from '../../shared/types'
import type { Store } from './store'
import type { McpManager } from './mcp'
import type { AgentOrchestrator } from '../agent/orchestrator'
import type { ModelClient } from '../agent/model'
import { executeLocalTool } from '../tools/local'
import { resolveAuthorizedPath } from './security'
import { testModelProvider } from './model-test'
import {
  applyForTrial, assertAiMateGatewayProvider, assertAiMateSession, cancelShopOrder,
  createShopOrder, demoPayShopOrder, fetchAccountOverview, fetchAiMateModels,
  loginAiMateAccount, logoutAiMateAccount, normalizeAiMateUrls, registerAiMateAccount, validateTrialApplicationInput,
} from './ai-mate'
import type { AiMateAccountLoginResult } from './ai-mate'
import { AI_MATE_PROVIDER_NAME, AI_MATE_SERVER_URL, selectGatewayModel } from '../../shared/providers'
import type { AiMateLoginInput, AiMateRegisterInput, TrialApplicationInput, WebhookChannel } from '../../shared/types'

import type { TaskScheduler } from './scheduler'
import type { EmailSettings } from '../../shared/types'
import { testEmailConnection } from './mailer'
import { testWebhookConnection } from './notifications'
import { isCredentialAuthError } from './credentials'
import type { CredentialManager } from './credentials'
import type { PermissionDialogManager } from './permission-dialog'
import type { WindowsUpdateManager } from './windows-updater'
import { resolveConfiguredServerUrl } from './app-config'

export interface IpcContext {
  store: Store
  mcp: McpManager
  orchestrator: AgentOrchestrator
  modelFactory: () => ModelClient
  scheduler: TaskScheduler
  credentials: CredentialManager
  permissionDialogs: PermissionDialogManager
  getWindow: () => BrowserWindow | null
  updater: WindowsUpdateManager
  offlineMode: import('../offline/offline-mode').OfflineModeManager
}

export function publicSettings(settings: AppSettings): AppSettings {
  return {
    ...settings,
    provider: { ...settings.provider, apiKeyEncrypted: undefined },
    cloud: { ...settings.cloud, tokenEncrypted: undefined },
    email: { ...settings.email, passwordEncrypted: undefined },
    dingtalk: { ...settings.dingtalk, webhookEncrypted: undefined, secretEncrypted: undefined },
    feishu: { ...settings.feishu, webhookEncrypted: undefined, secretEncrypted: undefined },
  }
}

function authorized(context: IpcContext, filePath: string, forWrite = false): string {
  return resolveAuthorizedPath(filePath, context.store.defaultWorkspace, context.store.getSettings().workspaceRoots, forWrite)
}

async function copyAttachments(workspace: string, sources: string[]): Promise<Attachment[]> {
  const uploadDirectory = path.join(workspace, 'uploads')
  await fs.promises.mkdir(uploadDirectory, { recursive: true })
  const attachments: Attachment[] = []
  let totalSize = 0
  for (const source of sources.slice(0, 10)) {
    if (typeof source !== 'string' || !source || source.includes('\0')) continue
    const stat = await fs.promises.stat(source)
    if (!stat.isFile()) continue
    if (stat.size > 25 * 1024 * 1024) throw new Error(`${path.basename(source)} 超过单文件 25MB 上限`)
    totalSize += stat.size
    if (totalSize > 100 * 1024 * 1024) throw new Error('单次上传文件总大小不能超过 100MB')
    const id = randomUUID()
    const name = path.basename(source).replace(/[<>:"|?*]/g, '-')
    const target = path.join(uploadDirectory, `${id.slice(0, 8)}-${name}`)
    await fs.promises.copyFile(source, target, fs.constants.COPYFILE_EXCL)
    attachments.push({ id, name, path: target, size: stat.size, extension: path.extname(name).toLowerCase().slice(1), createdAt: Date.now() })
  }
  return attachments
}

function accountCredentials(store: Store): { serverUrl: string; token: string } {
  const current = store.getSettings()
  if (!current.cloud.loggedInAt || !current.cloud.tokenEncrypted) throw new Error('请先登录 AI-Mate，再打开账户中心')
  assertAiMateGatewayProvider(current.provider, current.cloud)
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows DPAPI 安全存储当前不可用，无法读取云端凭证')
  try {
    return {
      serverUrl: current.cloud.serverUrl,
      token: safeStorage.decryptString(Buffer.from(current.cloud.tokenEncrypted!, 'base64')),
    }
  } catch {
    throw new Error('云端凭证无法读取，请退出后重新登录')
  }
}

export function registerCoreIpc(context: IpcContext): void {
  const { store, orchestrator } = context
  const configuredServerUrl = resolveConfiguredServerUrl(process.argv.includes('--smoke-test'))
  const initialSettings = store.getSettings()
  if (!initialSettings.cloud.loggedInAt && initialSettings.cloud.serverUrl === AI_MATE_SERVER_URL && configuredServerUrl !== AI_MATE_SERVER_URL) {
    store.saveSettings({
      ...initialSettings,
      provider: { ...initialSettings.provider, baseURL: normalizeAiMateUrls(configuredServerUrl).gatewayBase },
      cloud: { ...initialSettings.cloud, serverUrl: configuredServerUrl },
    })
  }
  const saveCloudLogin = (result: AiMateAccountLoginResult) => {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows DPAPI 安全存储当前不可用，无法安全保存云端凭证')
    const current = store.getSettings()
    const apiKeyEncrypted = result.apiKey
      ? safeStorage.encryptString(result.apiKey).toString('base64')
      : current.provider.apiKeyEncrypted
    const saved = store.saveSettings({
      ...current,
      provider: { ...result.provider, apiKeyEncrypted },
      cloud: { ...result.cloud, tokenEncrypted: safeStorage.encryptString(result.token).toString('base64') },
    })
    context.credentials.markConfigured({ kind: 'model', name: saved.provider.name })
    // 登录成功也触发一次静默检查；状态快照保证 renderer 稍后挂载仍能恢复提示。
    void context.updater.check(saved, false).catch(() => undefined)
    // The plain JWT and API key never leave the main process.
    return { settings: publicSettings(saved), models: result.models, newUser: result.newUser, giftCredits: result.giftCredits }
  }
  const synchronizeCloudModels = async () => {
    const current = store.getSettings()
    assertAiMateSession(current, false)
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows DPAPI 安全存储当前不可用，无法读取云端凭证')
    const token = safeStorage.decryptString(Buffer.from(current.cloud.tokenEncrypted!, 'base64'))
    const models = (await fetchAiMateModels(current.cloud.serverUrl, token)).filter((model) => model.status === 0)
    const selected = selectGatewayModel(models, current.provider.model)
    const settings = store.saveSettings({
      ...current,
      provider: {
        ...current.provider,
        name: AI_MATE_PROVIDER_NAME,
        model: selected?.modelName || '',
        maxTokens: selected?.maxTokens || current.provider.maxTokens,
      },
      cloud: { ...current.cloud, models },
    })
    return { settings, models }
  }
  ipcMain.handle('app:bootstrap', async () => {
    let settings = store.getSettings()
    try {
      assertAiMateGatewayProvider(settings.provider, settings.cloud)
      if (settings.provider.name !== AI_MATE_PROVIDER_NAME) {
        settings = store.saveSettings({ ...settings, provider: { ...settings.provider, name: AI_MATE_PROVIDER_NAME } })
      }
    } catch {
      settings = store.saveSettings({
        ...settings,
        provider: {
          ...settings.provider,
          name: AI_MATE_PROVIDER_NAME,
          baseURL: normalizeAiMateUrls(settings.cloud.serverUrl).gatewayBase,
          hasApiKey: false,
          apiKeyEncrypted: undefined,
        },
        cloud: { ...settings.cloud, loggedInAt: undefined },
      })
    }
    if (settings.cloud.loggedInAt && settings.cloud.tokenEncrypted) {
      try {
        settings = (await synchronizeCloudModels()).settings
      } catch {
        settings = store.saveSettings({ ...settings, cloud: { ...settings.cloud, loggedInAt: undefined } })
      }
    } else if (settings.cloud.loggedInAt) {
      settings = store.saveSettings({ ...settings, cloud: { ...settings.cloud, loggedInAt: undefined } })
    }
    return {
      sessions: store.getSessions(),
      settings: publicSettings(settings),
      skills: store.getSkills(),
      workflows: store.getWorkflows(),
      mcpServers: store.getMcpServers().map((server) => ({ ...server, env: Object.fromEntries(Object.keys(server.env || {}).map((key) => [key, ''])), status: 'disconnected' as const, toolCount: undefined, error: undefined })),
      credentials: store.getCredentialStates(),
      agents: AGENTS,
      defaultWorkspace: settings.defaultWorkspace,
      version: app.getVersion(),
    }
  })
  ipcMain.handle('session:create', (_event, mode: AgentMode) => {
    assertAiMateSession(store.getSettings())
    if (!['chat', 'agent', 'team'].includes(mode)) throw new Error('不支持的工作模式')
    return store.createSessionForMode(mode)
  })
  ipcMain.handle('session:delete', (_event, id: string) => {
    orchestrator.cancel(id)
    orchestrator.closeSession(id)
    store.deleteSession(id)
  })
  ipcMain.handle('session:close', (_event, id: string) => orchestrator.closeSession(id))
  ipcMain.handle('session:update', (_event, id: string, patch: Partial<Session>) => {
    if (patch.mode && !['chat', 'agent', 'team'].includes(patch.mode)) throw new Error('不支持的工作模式')
    if (patch.permissionMode && !['ask', 'full'].includes(patch.permissionMode)) throw new Error('不支持的权限模式')
    if (patch.executionMode && !isExecutionMode(patch.executionMode)) throw new Error('不支持的执行模式')
    if (patch.workspace) {
      if (!fs.existsSync(patch.workspace) || !fs.statSync(patch.workspace).isDirectory()) throw new Error('工作区目录不存在')
      const settings = store.getSettings()
      store.saveSettings({ ...settings, workspaceRoots: [...settings.workspaceRoots, patch.workspace] })
    }
    return store.updateSession(id, (current) => {
      if (patch.title?.trim()) current.title = patch.title.trim().slice(0, 100)
      if (patch.mode) current.mode = patch.mode
      if (patch.executionMode) current.executionMode = patch.executionMode
      if (patch.permissionMode) current.permissionMode = patch.permissionMode
      if (patch.workspace) current.workspace = patch.workspace
    })
  })
  ipcMain.handle('agent:send', (_event, id: string, input: string, attachments: Attachment[] = [], skillIds?: string[]) => {
    assertAiMateSession(store.getSettings())
    return orchestrator.start(id, input, skillIds, attachments)
  })
  ipcMain.handle('agent:regenerate', (_event, id: string, messageId: string) => {
    assertAiMateSession(store.getSettings())
    return orchestrator.regenerate(id, messageId)
  })
  ipcMain.handle('agent:cancel', (_event, id: string) => orchestrator.cancel(id))
  ipcMain.handle('permission:respond', (_event, id: string, decision: PermissionDecision) => {
    if (typeof id !== 'string' || !['once', 'session', 'deny'].includes(decision)) throw new Error('授权响应无效')
    context.permissionDialogs.respond(id, decision)
  })
  ipcMain.handle('settings:save', (_event, value: AppSettings, apiKey?: string, emailPassword?: string) => {
    const current = store.getSettings()
    const defaultWorkspace = value.defaultWorkspace || current.defaultWorkspace
    if (!fs.existsSync(defaultWorkspace) || !fs.statSync(defaultWorkspace).isDirectory()) throw new Error('默认工作文件夹不存在或不是目录')
    const next: AppSettings = {
      ...value,
      defaultWorkspace,
      concurrency: Math.max(1, Math.min(4, Number(value.concurrency) || 3)),
      maxSteps: Math.max(2, Math.min(500, Number(value.maxSteps) || 150)),
      documentFontScale: Math.max(1, Math.min(1.5, Number(value.documentFontScale) || 1.1)),
      uiFontSize: ['standard', 'large', 'xlarge'].includes(value.uiFontSize) ? value.uiFontSize : 'standard',
      debugLogging: Boolean(value.debugLogging),
      workspaceRoots: [...value.workspaceRoots, defaultWorkspace].filter((root) => fs.existsSync(root) && fs.statSync(root).isDirectory()),
      enabledAgents: value.enabledAgents.filter((id) => AGENTS.some((agent) => agent.id === id)),
      provider: { ...value.provider, apiKeyEncrypted: current.provider.apiKeyEncrypted },
      cloud: { ...current.cloud, ...(value.cloud || {}), tokenEncrypted: current.cloud.tokenEncrypted },
      email: {
        ...current.email,
        ...(value.email || {}),
        passwordEncrypted: current.email.passwordEncrypted,
        recipients: Array.isArray(value.email?.recipients) ? value.email.recipients : current.email.recipients,
      },
      dingtalk: {
        ...current.dingtalk,
        ...(value.dingtalk || {}),
        webhookEncrypted: (value.dingtalk?.hasWebhook ?? current.dingtalk.hasWebhook) ? current.dingtalk.webhookEncrypted : undefined,
        secretEncrypted: (value.dingtalk?.hasSecret ?? current.dingtalk.hasSecret) ? current.dingtalk.secretEncrypted : undefined,
        testedAt: (value.dingtalk?.hasWebhook ?? current.dingtalk.hasWebhook) ? value.dingtalk?.testedAt ?? current.dingtalk.testedAt : undefined,
      },
      feishu: {
        ...current.feishu,
        ...(value.feishu || {}),
        webhookEncrypted: (value.feishu?.hasWebhook ?? current.feishu.hasWebhook) ? current.feishu.webhookEncrypted : undefined,
        secretEncrypted: (value.feishu?.hasSecret ?? current.feishu.hasSecret) ? current.feishu.secretEncrypted : undefined,
        testedAt: (value.feishu?.hasWebhook ?? current.feishu.hasWebhook) ? value.feishu?.testedAt ?? current.feishu.testedAt : undefined,
      },
    }
    assertAiMateGatewayProvider(next.provider, next.cloud)
    if (apiKey?.trim()) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows DPAPI 安全存储当前不可用，无法安全保存 API Key')
      next.provider.apiKeyEncrypted = safeStorage.encryptString(apiKey.trim()).toString('base64')
      next.provider.hasApiKey = true
    } else if (!value.provider.hasApiKey) {
      next.provider.apiKeyEncrypted = undefined
      next.provider.hasApiKey = false
    }
    if (emailPassword?.trim()) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows DPAPI 安全存储当前不可用，无法安全保存邮箱授权码')
      next.email.passwordEncrypted = safeStorage.encryptString(emailPassword.trim()).toString('base64')
      next.email.hasPassword = true
    } else if (!value.email?.hasPassword) {
      next.email.passwordEncrypted = undefined
      next.email.hasPassword = false
    }
    const emailChanged = Boolean(emailPassword?.trim())
      || (['smtpHost', 'smtpPort', 'secure', 'user', 'from'] as const).some((key) => current.email[key] !== next.email[key])
      || JSON.stringify(current.email.recipients) !== JSON.stringify(next.email.recipients)
      || current.email.hasPassword !== next.email.hasPassword
    next.email.testedAt = emailChanged ? undefined : current.email.testedAt
    const saved = store.saveSettings(next)
    if (apiKey?.trim() || current.provider.name !== next.provider.name || current.provider.baseURL !== next.provider.baseURL || current.provider.model !== next.provider.model || current.provider.hasApiKey !== next.provider.hasApiKey) context.credentials.markConfigured({ kind: 'model', name: next.provider.name })
    if (emailPassword?.trim() || current.email.smtpHost !== next.email.smtpHost || current.email.user !== next.email.user) context.credentials.markConfigured({ kind: 'email', name: next.email.user || 'SMTP 邮箱' })
    return publicSettings(saved)
  })
  ipcMain.handle('ai-mate:login', async (_event, input: AiMateLoginInput) => {
    if (!input || typeof input.username !== 'string' || typeof input.password !== 'string') {
      throw new Error('请完整填写账号和密码')
    }
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows DPAPI 安全存储当前不可用，无法安全保存云端凭证')
    const current = store.getSettings()
    const result = await loginAiMateAccount({ ...input, serverUrl: configuredServerUrl }, current.provider, current.cloud)
    return saveCloudLogin(result)
  })
  ipcMain.handle('ai-mate:register', async (_event, input: AiMateRegisterInput) => {
    if (!input || typeof input.username !== 'string' || typeof input.password !== 'string'
      || (input.nickName !== undefined && typeof input.nickName !== 'string')) {
      throw new Error('请完整填写注册账号和密码')
    }
    // Check before creating an account so unavailable credential storage cannot strand a new user.
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows DPAPI 安全存储当前不可用，无法安全保存云端凭证')
    const current = store.getSettings()
    const result = await registerAiMateAccount({ ...input, serverUrl: configuredServerUrl }, current.provider, current.cloud)
    return saveCloudLogin(result)
  })
  ipcMain.handle('ai-mate:logout', async () => {
    const current = store.getSettings()
    for (const session of store.getSessions()) {
      if (session.status === 'running' || session.status === 'planning') orchestrator.cancel(session.id)
    }
    if (current.cloud.tokenEncrypted && safeStorage.isEncryptionAvailable()) {
      try {
        const token = safeStorage.decryptString(Buffer.from(current.cloud.tokenEncrypted, 'base64'))
        await logoutAiMateAccount(current.cloud.serverUrl, token)
      } catch {
        // Local logout must still succeed if the server is unavailable or the JWT already expired.
      }
    }
    const saved = store.saveSettings({
      ...current,
      cloud: { ...current.cloud, tokenEncrypted: undefined, loggedInAt: undefined, nickName: '', models: [] },
    })
    return publicSettings(saved)
  })
  ipcMain.handle('ai-mate:models', async () => {
    const result = await synchronizeCloudModels()
    return { settings: publicSettings(result.settings), models: result.models }
  })
  ipcMain.handle('account:overview', async () => {
    const { serverUrl, token } = accountCredentials(store)
    return fetchAccountOverview(serverUrl, token)
  })
  ipcMain.handle('shop:order:create', async (_event, productId: number, requestId?: string) => {
    if (!Number.isSafeInteger(productId) || productId <= 0) throw new Error('商品编号无效')
    if (requestId !== undefined && (typeof requestId !== 'string' || requestId.length > 64)) throw new Error('购买请求编号无效')
    const { serverUrl, token } = accountCredentials(store)
    return createShopOrder(serverUrl, token, productId, requestId || randomUUID())
  })
  ipcMain.handle('shop:order:demo-pay', async (_event, orderNo: string) => {
    if (typeof orderNo !== 'string' || !orderNo.trim() || orderNo.trim().length > 40) throw new Error('订单编号无效')
    const { serverUrl, token } = accountCredentials(store)
    return demoPayShopOrder(serverUrl, token, orderNo)
  })
  ipcMain.handle('shop:order:cancel', async (_event, orderNo: string) => {
    if (typeof orderNo !== 'string' || !orderNo.trim() || orderNo.trim().length > 40) throw new Error('订单编号无效')
    const { serverUrl, token } = accountCredentials(store)
    return cancelShopOrder(serverUrl, token, orderNo)
  })
  ipcMain.handle('trial:apply', async (_event, input: TrialApplicationInput) => {
    const value = validateTrialApplicationInput(input)
    const { serverUrl, token } = accountCredentials(store)
    return applyForTrial(serverUrl, token, value)
  })
  ipcMain.handle('email:test', async (_event, settings: EmailSettings, password?: string) => {
    let resolved = password?.trim() || ''
    if (!resolved && store.getSettings().email.passwordEncrypted) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows DPAPI 安全存储当前不可用，无法读取邮箱授权码')
      resolved = safeStorage.decryptString(Buffer.from(store.getSettings().email.passwordEncrypted!, 'base64'))
    }
    const result = await testEmailConnection(settings, resolved)
    const reference = { kind: 'email' as const, name: settings.user || 'SMTP 邮箱' }
    let publicResult: AppSettings | undefined
    if (result.success) {
      const current = store.getSettings()
      let passwordEncrypted = current.email.passwordEncrypted
      if (resolved) {
        if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows DPAPI 安全存储当前不可用，无法保存邮箱授权码')
        passwordEncrypted = safeStorage.encryptString(resolved).toString('base64')
      }
      const saved = store.saveSettings({
        ...current,
        email: { ...settings, passwordEncrypted, hasPassword: Boolean(passwordEncrypted), testedAt: Date.now() },
      })
      publicResult = publicSettings(saved)
      context.credentials.markValid(reference)
    } else if (isCredentialAuthError(result.message)) context.credentials.markAuthError(reference, result.message)
    return { ...result, settings: publicResult }
  })
  ipcMain.handle('webhook:test', async (_event, channel: WebhookChannel, webhook?: string, secret?: string) => {
    if (!['dingtalk', 'feishu'].includes(channel)) throw new Error('不支持的通知渠道')
    const current = store.getSettings()
    const existing = current[channel]
    let resolvedWebhook = webhook?.trim() || ''
    let resolvedSecret = secret?.trim() || ''
    if (!resolvedWebhook && existing.webhookEncrypted) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows DPAPI 安全存储当前不可用，无法读取 Webhook')
      resolvedWebhook = safeStorage.decryptString(Buffer.from(existing.webhookEncrypted, 'base64'))
    }
    if (!resolvedSecret && existing.secretEncrypted) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows DPAPI 安全存储当前不可用，无法读取机器人密钥')
      resolvedSecret = safeStorage.decryptString(Buffer.from(existing.secretEncrypted, 'base64'))
    }
    const result = await testWebhookConnection(channel, resolvedWebhook, resolvedSecret)
    let publicResult: AppSettings | undefined
    if (result.success) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows DPAPI 安全存储当前不可用，无法保存机器人配置')
      const saved = store.saveSettings({
        ...current,
        [channel]: {
          hasWebhook: true,
          webhookEncrypted: safeStorage.encryptString(resolvedWebhook).toString('base64'),
          hasSecret: Boolean(resolvedSecret),
          secretEncrypted: resolvedSecret ? safeStorage.encryptString(resolvedSecret).toString('base64') : undefined,
          testedAt: Date.now(),
        },
      })
      publicResult = publicSettings(saved)
    }
    return { ...result, settings: publicResult }
  })
  ipcMain.handle('model:test', async (_event, provider: ProviderSettings, apiKey?: string) => {
    if (!provider || typeof provider.baseURL !== 'string' || typeof provider.model !== 'string') throw new Error('模型配置无效')
    const current = store.getSettings()
    assertAiMateSession(current)
    assertAiMateGatewayProvider(provider, current.cloud)
    let resolvedKey = apiKey?.trim() || undefined
    if (!resolvedKey && provider.hasApiKey && store.getSettings().provider.apiKeyEncrypted) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows DPAPI 安全存储当前不可用，无法读取已保存的 API Key')
      resolvedKey = safeStorage.decryptString(Buffer.from(store.getSettings().provider.apiKeyEncrypted!, 'base64'))
    }
    const result = await testModelProvider(provider, resolvedKey)
    const reference = { kind: 'model' as const, name: provider.name || '模型服务' }
    if (result.success) context.credentials.markValid(reference)
    else if (isCredentialAuthError(result.message)) context.credentials.markAuthError(reference, result.message)
    return result
  })
  ipcMain.handle('credentials:set-expiry', (_event, reference: CredentialReference, expiresAt?: number) => {
    if (!reference || !['model', 'email', 'mcp'].includes(reference.kind) || typeof reference.name !== 'string') throw new Error('凭证配置无效')
    if (reference.kind === 'mcp' && !store.getMcpServers().some((server) => server.id === reference.resourceId)) throw new Error('MCP 服务不存在')
    return context.credentials.setExpiry({ kind: reference.kind, resourceId: reference.resourceId, name: reference.name.slice(0, 200) }, expiresAt)
  })
  ipcMain.handle('dialog:directory', async () => {
    const win = context.getWindow()
    if (!win) throw new Error('应用窗口尚未就绪')
    const result = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] })
    return result.canceled ? null : result.filePaths[0]
  })
  ipcMain.handle('dialog:files', async (_event, sessionId: string) => {
    const win = context.getWindow()
    if (!win) throw new Error('应用窗口尚未就绪')
    const session = store.getSession(sessionId)
    const result = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '常用文档', extensions: ['pdf', 'doc', 'docx', 'docm', 'rtf', 'odt', 'ppt', 'pptx', 'pptm', 'xls', 'xlsx', 'xlsm', 'ods', 'csv', 'md', 'markdown', 'txt'] },
        { name: '文本与代码', extensions: ['txt', 'md', 'markdown', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'xml', 'html', 'htm', 'css', 'js', 'jsx', 'ts', 'tsx', 'py', 'java', 'go', 'rs', 'c', 'cpp', 'h', 'hpp', 'cs', 'php', 'rb', 'swift', 'kt', 'sql', 'sh', 'bash', 'ps1', 'cmd', 'bat', 'log', 'ini', 'conf', 'env', 'vue', 'scss', 'less'] },
        { name: '数据文件', extensions: ['csv', 'json', 'jsonl', 'xml', 'yaml', 'yml', 'parquet', 'ndjson', 'tsv'] },
        { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tiff', 'tif', 'heic', 'svg'] },
        { name: '压缩包', extensions: ['zip', 'tar', 'gz', '7z', 'rar'] },
        { name: '全部文件', extensions: ['*'] },
      ],
    })
    if (result.canceled) return []
    return copyAttachments(session.workspace, result.filePaths)
  })
  ipcMain.handle('dialog:import-files', async (_event, sessionId: string, sources: string[]) => {
    if (!Array.isArray(sources) || !sources.length) return []
    const session = store.getSession(sessionId)
    return copyAttachments(session.workspace, sources)
  })
  ipcMain.handle('file:list', async (_event, directory?: string) => {
    const target = authorized(context, directory || store.defaultWorkspace)
    if (!(await fs.promises.stat(target)).isDirectory()) throw new Error('目标不是目录')
    const entries = await fs.promises.readdir(target, { withFileTypes: true })
    return Promise.all(entries.filter((entry) => !entry.isSymbolicLink()).slice(0, 500).map(async (entry) => {
      const fullPath = path.join(target, entry.name)
      const stat = await fs.promises.stat(fullPath)
      return { name: entry.name, path: fullPath, type: entry.isDirectory() ? 'directory' as const : 'file' as const, size: stat.size, modifiedAt: stat.mtimeMs }
    }))
  })
  ipcMain.handle('file:read', (_event, filePath: string) => executeLocalTool('read_file', { path: filePath }, { workspace: store.defaultWorkspace, roots: store.getSettings().workspaceRoots, allowShell: false }))
  ipcMain.handle('file:write', async (_event, filePath: string, content: string) => {
    await executeLocalTool('write_file', { path: filePath, content }, { workspace: store.defaultWorkspace, roots: store.getSettings().workspaceRoots, allowShell: false })
  })
  ipcMain.handle('file:open', async (_event, filePath: string) => {
    const error = await shell.openPath(authorized(context, filePath))
    if (error) throw new Error(error)
  })
  ipcMain.handle('file:reveal', (_event, filePath: string) => {
    shell.showItemInFolder(authorized(context, filePath))
  })

  // ===== 客户端应用自更新 =====
  ipcMain.handle('app:update-state', () => context.updater.getState())
  ipcMain.handle('app:update-check', (_event, manual: boolean) =>
    context.updater.check(store.getSettings(), manual))
  ipcMain.handle('app:update-download', () => context.updater.download())
  ipcMain.handle('app:update-install', () => context.updater.install())
}
