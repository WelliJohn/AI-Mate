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
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { AGENTS, isExecutionMode } from '../../shared/data'
import type { AgentMode, AppSettings, Attachment, CredentialReference, PermissionDecision, Session } from '../../shared/types'
import type { Store } from './store'
import type { McpManager } from './mcp'
import type { AgentOrchestrator } from '../agent/orchestrator'
import type { ModelClient } from '../agent/model'
import { executeLocalTool } from '../tools/local'
import { isSensitivePath, resolveAuthorizedPath } from './security'
import { testModelProvider } from './model-test'
import { decryptSecret, encryptSecret, isCredentialDecryptError } from './safe-vault'
import type { WebhookChannel } from '../../shared/types'

import type { TaskScheduler } from './scheduler'
import type { EmailSettings } from '../../shared/types'
import { testEmailConnection } from './mailer'
import { testWebhookConnection } from './notifications'
import { isCredentialAuthError } from './credentials'
import type { CredentialManager } from './credentials'
import type { PermissionDialogManager } from './permission-dialog'
import type { ProviderStore } from '../providers/provider-store'
import { getPlatformAdapter } from '../platform'
import { sessionExportFileName, sessionToMarkdown } from './session-export'

export interface IpcContext {
  store: Store
  mcp: McpManager
  orchestrator: AgentOrchestrator
  modelFactory: () => ModelClient
  scheduler: TaskScheduler
  credentials: CredentialManager
  permissionDialogs: PermissionDialogManager
  getWindow: () => BrowserWindow | null
  providers: ProviderStore
}

/** 下发渲染层前剥离一切密文（新架构密钥已在独立密钥箱，这里做防御性清理）。 */
export function publicSettings(settings: AppSettings): AppSettings {
  return {
    ...settings,
    provider: { ...settings.provider, apiKeyEncrypted: undefined },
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
    if (isSensitivePath(source)) throw new Error(`${path.basename(source)} 属于密钥、证书或凭证类敏感资源，默认禁止上传给 Agent`)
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

/** 无可用模型服务时统一报错，替代旧的登录守卫。 */
function assertProviderReady(context: IpcContext): void {
  let resolved: ReturnType<IpcContext['providers']['resolveActiveSettings']>
  try {
    resolved = context.providers.resolveActiveSettings()
  } catch (error) {
    if (isCredentialDecryptError(error)) {
      throw new Error('模型 API Key 已失效（常见于未签名预览版更新后签名变化，或系统钥匙串变化）。请到「设置 → 模型服务」重新填写 API Key。')
    }
    throw error
  }
  if (!resolved) throw new Error('尚未配置模型服务，请先在「设置 → 模型服务」中添加百炼 / 腾讯云 / Kimi / 智谱 / 千帆 / Ollama 或网关')
}

export function registerCoreIpc(context: IpcContext): void {
  const { store, orchestrator, providers } = context

  ipcMain.handle('app:bootstrap', async () => {
    const settings = store.getSettings()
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
      platform: process.platform,
      hasCommandSandbox: getPlatformAdapter().hasCommandSandbox,
      providers: providers.list(),
      activeProviderId: providers.activeId(),
    }
  })

  ipcMain.handle('session:create', (_event, mode: AgentMode) => {
    assertProviderReady(context)
    if (!['chat', 'agent', 'team'].includes(mode)) throw new Error('不支持的工作模式')
    return store.createSessionForMode(mode)
  })
  ipcMain.handle('session:delete', (_event, id: string) => {
    orchestrator.cancel(id)
    orchestrator.closeSession(id)
    store.deleteSession(id)
  })
  ipcMain.handle('session:close', (_event, id: string) => orchestrator.closeSession(id))
  ipcMain.handle('session:export', async (_event, id: string) => {
    const win = context.getWindow()
    if (!win) throw new Error('应用窗口尚未就绪')
    const session = store.getSession(id)
    if (!session.messages.length) throw new Error('当前会话还没有内容，暂无可导出的对话')
    const result = await dialog.showSaveDialog(win, {
      title: '导出对话为 Markdown',
      defaultPath: path.join(app.getPath('downloads'), sessionExportFileName(session)),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    })
    if (result.canceled || !result.filePath) return null
    await fs.promises.writeFile(result.filePath, sessionToMarkdown(session), 'utf8')
    return result.filePath
  })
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
    assertProviderReady(context)
    return orchestrator.start(id, input, skillIds, attachments)
  })
  ipcMain.handle('agent:regenerate', (_event, id: string, messageId: string) => {
    assertProviderReady(context)
    return orchestrator.regenerate(id, messageId)
  })
  ipcMain.handle('agent:cancel', (_event, id: string) => orchestrator.cancel(id))
  ipcMain.handle('permission:respond', (_event, id: string, decision: PermissionDecision) => {
    if (typeof id !== 'string' || !['once', 'session', 'deny'].includes(decision)) throw new Error('授权响应无效')
    context.permissionDialogs.respond(id, decision)
  })

  ipcMain.handle('settings:save', (_event, value: AppSettings, emailPassword?: string) => {
    const current = store.getSettings()
    const defaultWorkspace = value.defaultWorkspace || current.defaultWorkspace
    if (!fs.existsSync(defaultWorkspace) || !fs.statSync(defaultWorkspace).isDirectory()) throw new Error('默认工作文件夹不存在或不是目录')
    const next: AppSettings = {
      ...value,
      // provider 镜像由 ProviderStore 驱动，设置页不直接改写模型连接字段。
      provider: current.provider,
      defaultWorkspace,
      concurrency: Math.max(1, Math.min(4, Number(value.concurrency) || 3)),
      maxSteps: Math.max(2, Math.min(500, Number(value.maxSteps) || 150)),
      documentFontScale: Math.max(1, Math.min(1.5, Number(value.documentFontScale) || 1.1)),
      uiFontSize: ['standard', 'large', 'xlarge'].includes(value.uiFontSize) ? value.uiFontSize : 'standard',
      debugLogging: Boolean(value.debugLogging),
      workspaceRoots: [...value.workspaceRoots, defaultWorkspace].filter((root) => fs.existsSync(root) && fs.statSync(root).isDirectory()),
      enabledAgents: value.enabledAgents.filter((id) => AGENTS.some((agent) => agent.id === id)),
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
    if (emailPassword?.trim()) {
      next.email.passwordEncrypted = encryptSecret(emailPassword.trim())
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
    if (emailPassword?.trim() || current.email.smtpHost !== next.email.smtpHost || current.email.user !== next.email.user) context.credentials.markConfigured({ kind: 'email', name: next.email.user || 'SMTP 邮箱' })
    return publicSettings(saved)
  })

  ipcMain.handle('email:test', async (_event, settings: EmailSettings, password?: string) => {
    let resolved = password?.trim() || ''
    if (!resolved && store.getSettings().email.passwordEncrypted) {
      resolved = decryptSecret(store.getSettings().email.passwordEncrypted, '邮箱授权码')
    }
    const result = await testEmailConnection(settings, resolved)
    const reference = { kind: 'email' as const, name: settings.user || 'SMTP 邮箱' }
    let publicResult: AppSettings | undefined
    if (result.success) {
      const current = store.getSettings()
      let passwordEncrypted = current.email.passwordEncrypted
      if (resolved) passwordEncrypted = encryptSecret(resolved)
      const saved = store.saveSettings({ ...current, email: { ...settings, passwordEncrypted, hasPassword: Boolean(passwordEncrypted), testedAt: Date.now() } })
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
    if (!resolvedWebhook && existing.webhookEncrypted) resolvedWebhook = decryptSecret(existing.webhookEncrypted, '机器人 Webhook')
    if (!resolvedSecret && existing.secretEncrypted) resolvedSecret = decryptSecret(existing.secretEncrypted, '机器人签名密钥')
    const result = await testWebhookConnection(channel, resolvedWebhook, resolvedSecret)
    let publicResult: AppSettings | undefined
    if (result.success) {
      const saved = store.saveSettings({
        ...current,
        [channel]: {
          hasWebhook: true,
          webhookEncrypted: encryptSecret(resolvedWebhook),
          hasSecret: Boolean(resolvedSecret),
          secretEncrypted: resolvedSecret ? encryptSecret(resolvedSecret) : undefined,
          testedAt: Date.now(),
        },
      })
      publicResult = publicSettings(saved)
    }
    return { ...result, settings: publicResult }
  })

  ipcMain.handle('model:test-current', async () => {
    const resolved = providers.resolveActiveSettings()
    if (!resolved) throw new Error('尚未配置模型服务，请先在「设置 → 模型服务」中添加一个模型服务')
    const result = await testModelProvider(resolved.settings, resolved.apiKey)
    const reference = { kind: 'model' as const, name: resolved.settings.name || '模型服务' }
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
        { name: '文本与代码', extensions: ['txt', 'md', 'markdown', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'xml', 'html', 'htm', 'css', 'js', 'jsx', 'ts', 'tsx', 'py', 'java', 'go', 'rs', 'c', 'cpp', 'h', 'hpp', 'cs', 'php', 'rb', 'swift', 'kt', 'sql', 'sh', 'bash', 'log', 'ini', 'conf', 'env', 'vue', 'scss', 'less'] },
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
}
