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
import { app, dialog, ipcMain } from 'electron'
import type { McpServerConfig, McpServerDraft, McpTestResult, Workflow, ScheduledTask } from '../../shared/types'
import type { IpcContext } from './ipc'
import { DEFAULT_WORKFLOWS, isExecutionMode } from '../../shared/data'
import { importSkillPackage } from './skill-import'
import { isCredentialAuthError } from './credentials'
import { assertNotificationVerified, notificationChannelNames } from './notifications'
import { encryptSecret } from './safe-vault'

function encryptEnv(env: Record<string, string> | undefined, previous: Record<string, string> | undefined): Record<string, string> {
  return Object.fromEntries(Object.entries(env || {}).map(([key, value]) => {
    if (!value && previous?.[key]) return [key, previous[key]]
    if (value.startsWith('safe:')) return [key, value]
    return [key, `safe:${encryptSecret(value)}`]
  }))
}

function publicMcp(server: McpServerConfig): McpServerConfig {
  return { ...server, env: Object.fromEntries(Object.keys(server.env || {}).map((key) => [key, ''])) }
}

/** 草稿/保存前的统一表单校验，错误信息直接面向用户。 */
function validateMcpDraft(input: McpServerDraft): void {
  if (!input.name?.trim()) throw new Error('MCP 服务名称不能为空')
  if (!['stdio', 'http'].includes(input.transport)) throw new Error('不支持的 MCP 传输方式')
  if (input.transport === 'stdio') {
    if (!input.command?.trim()) throw new Error('本地 stdio 服务必须配置启动命令')
  } else if (!input.url?.trim() || !/^https?:\/\//.test(input.url.trim())) {
    throw new Error('远程 HTTP 服务必须配置有效的 http(s) URL')
  }
}

export function registerExtensionIpc(context: IpcContext): void {
  const { store, mcp, orchestrator } = context
  ipcMain.handle('workflow:save', (_event, input: Partial<Workflow> & Pick<Workflow, 'name' | 'prompt'>) => {
    if (!input.name?.trim() || !input.prompt?.trim()) throw new Error('工作流名称和提示词不能为空')
    const workflows = store.getWorkflows()
    const now = Date.now()
    const existing = workflows.find((workflow) => workflow.id === input.id)
    const workflow: Workflow = {
      id: existing?.id || randomUUID(),
      name: input.name.trim().slice(0, 100),
      description: String(input.description || '').slice(0, 500),
      prompt: input.prompt.slice(0, 50000),
      mode: input.mode && ['chat', 'agent', 'team'].includes(input.mode) ? input.mode : 'agent',
      skills: Array.isArray(input.skills) ? input.skills.filter((id) => store.getSkills().some((skill) => skill.id === id)) : [],
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      lastRunAt: existing?.lastRunAt,
      runCount: existing?.runCount || 0,
    }
    store.saveWorkflows([...workflows.filter((item) => item.id !== workflow.id), workflow])
    return workflow
  })
  ipcMain.handle('workflow:delete', (_event, id: string) => {
    if (DEFAULT_WORKFLOWS.some((workflow) => workflow.id === id)) throw new Error('内置工作流不可删除，可以编辑后另存为自定义工作流')
    store.saveWorkflows(store.getWorkflows().filter((workflow) => workflow.id !== id))
  })
  ipcMain.handle('workflow:run', (_event, id: string, sessionId: string, input?: string) => {
    const workflow = store.getWorkflows().find((item) => item.id === id)
    if (!workflow) throw new Error('工作流不存在')
    const session = store.getSession(sessionId)
    const prompt = workflow.prompt.replaceAll('{{input}}', input?.trim() || '请根据当前工作区资料完成任务').replaceAll('{{workspace}}', session.workspace)
    store.saveWorkflows(store.getWorkflows().map((item) => item.id === id ? { ...item, lastRunAt: Date.now(), runCount: item.runCount + 1 } : item))
    store.updateSession(sessionId, (current) => { current.mode = workflow.mode })
    orchestrator.start(sessionId, prompt, workflow.skills)
  })
  ipcMain.handle('skill:import', async (_event, directory = false) => {
    const win = context.getWindow()
    if (!win) throw new Error('应用窗口尚未就绪')
    const picked = await dialog.showOpenDialog(win, directory ? { properties: ['openDirectory'] } : { properties: ['openFile'], filters: [{ name: 'Agent Skills', extensions: ['json', 'md'] }] })
    if (picked.canceled || !picked.filePaths[0]) return null
    return importSkillPackage(store, picked.filePaths[0], directory)
  })
  ipcMain.handle('skill:toggle', (_event, id: string, enabled: boolean) => {
    const skills = store.getSkills()
    if (!skills.some((skill) => skill.id === id)) throw new Error('技能不存在')
    return store.saveSkills(skills.map((skill) => skill.id === id ? { ...skill, enabled: Boolean(enabled) } : skill))
  })
  ipcMain.handle('skill:organize', (_event, ids: string[], organization: { customCategory?: string | null; group?: string | null }) => {
    if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some((id) => typeof id !== 'string')) throw new Error('请选择要整理的技能')
    if (!organization || typeof organization !== 'object') throw new Error('分类或分组信息无效')
    return store.organizeSkills([...new Set(ids)], { customCategory: organization.customCategory, group: organization.group })
  })
  ipcMain.handle('skill:delete', (_event, id: string) => store.deleteSkill(id))
  ipcMain.handle('skill:restore-builtins', () => store.restoreBuiltinSkills())
  ipcMain.handle('mcp:test-draft', async (_event, draft: McpServerDraft): Promise<McpTestResult> => {
    validateMcpDraft(draft)
    const env = encryptEnv(draft.env, undefined)
    try {
      const { toolCount } = await mcp.testDraft({ ...draft, env }, store.defaultWorkspace)
      return { success: true, toolCount, message: `连接成功，发现 ${toolCount} 个工具` }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { success: false, toolCount: 0, message: `连接失败：${message}` }
    }
  })
  ipcMain.handle('mcp:save', async (_event, input: McpServerConfig) => {
    validateMcpDraft(input)
    const servers = store.getMcpServers()
    const previous = servers.find((server) => server.id === input.id)
    await mcp.disconnect(input.id)
    // 「先测试后启用」：只有凭证状态机标记为 valid 的连接才允许启用，
    // 新建或未通过测试的连接默认停用，Agent 不会自动加载未验证连接。
    const verified = context.credentials.list().some((state) =>
      state.kind === 'mcp' && state.resourceId === input.id && state.status === 'valid')
    const enabled = verified && Boolean(input.enabled)
    const server: McpServerConfig = {
      id: previous?.id || randomUUID(),
      name: input.name.trim().slice(0, 100),
      transport: input.transport,
      command: String(input.command || '').slice(0, 1000),
      args: Array.isArray(input.args) ? input.args.slice(0, 50).map((arg) => String(arg).slice(0, 2000)) : [],
      url: String(input.url || '').slice(0, 2000),
      env: encryptEnv(input.env, previous?.env),
      enabled,
      status: enabled ? previous?.status : 'disconnected',
    }
    const saved = store.saveMcpServers([...servers.filter((item) => item.id !== server.id), server])
    if (!previous || previous.command !== server.command || previous.url !== server.url || previous.transport !== server.transport || Object.values(input.env || {}).some((value) => value.trim())) context.credentials.markConfigured({ kind: 'mcp', resourceId: server.id, name: server.name })
    return saved.map(publicMcp)
  })
  ipcMain.handle('mcp:delete', async (_event, id: string) => {
    const previous = store.getMcpServers().find((server) => server.id === id)
    await mcp.disconnect(id)
    if (previous) context.credentials.remove({ kind: 'mcp', resourceId: id, name: previous.name })
    return store.saveMcpServers(store.getMcpServers().filter((server) => server.id !== id)).map(publicMcp)
  })
  ipcMain.handle('mcp:test', async (_event, id: string) => {
    const server = store.getMcpServers().find((item) => item.id === id)
    if (!server) throw new Error('MCP 服务不存在')
    try {
      const tested = await mcp.test(server, store.defaultWorkspace)
      store.saveMcpServers(store.getMcpServers().map((item) => item.id === id ? tested : item))
      context.credentials.markValid({ kind: 'mcp', resourceId: id, name: server.name })
      return publicMcp({ ...tested, toolCount: tested.toolCount, status: 'connected' })
    } catch (error) {
      if (isCredentialAuthError(error)) context.credentials.markAuthError({ kind: 'mcp', resourceId: id, name: server.name }, error)
      const failed = { ...server, status: 'error' as const, error: error instanceof Error ? error.message : String(error) }
      store.saveMcpServers(store.getMcpServers().map((item) => item.id === id ? failed : item))
      throw error
    }
  })
  ipcMain.handle('audit:export', async () => {
    const win = context.getWindow()
    if (!win) throw new Error('应用窗口尚未就绪')
    const result = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), `ai-mate-audit-${new Date().toISOString().slice(0, 10)}.jsonl`), filters: [{ name: 'Audit Log', extensions: ['jsonl'] }] })
    if (result.canceled || !result.filePath) return null
    await fs.promises.copyFile(store.getAuditPath(), result.filePath)
    return result.filePath
  })
  ipcMain.handle('schedule:list', () => store.getSchedules())
  ipcMain.handle('schedule:save', (_event, input: Partial<ScheduledTask> & Pick<ScheduledTask, 'name' | 'prompt' | 'timeHHmm'>) => {
    if (!input.name?.trim()) throw new Error('定时任务名称不能为空')
    if (!input.prompt?.trim()) throw new Error('任务内容不能为空')
    if (!/^\d{1,2}:\d{2}$/.test(input.timeHHmm?.trim() || '')) throw new Error('触发时间格式应为 HH:mm，例如 09:00')
    const now = Date.now()
    const existing = input.id ? store.getSchedules().find((item) => item.id === input.id) : undefined
    const channel = input.notificationChannel || existing?.notificationChannel || 'email'
    if (!['email', 'dingtalk', 'feishu'].includes(channel)) throw new Error('不支持的通知渠道')
    const settings = store.getSettings()
    assertNotificationVerified(settings, channel)
    const recipients = Array.isArray(input.recipients) ? input.recipients.filter((item) => typeof item === 'string' && item.trim()) : existing?.recipients || []
    if (channel === 'email' && !recipients.length && !settings.email.recipients.length) throw new Error('请填写任务收件人，或在通知渠道中配置默认收件人')
    const task: ScheduledTask = {
      id: existing?.id || randomUUID(),
      name: input.name.trim().slice(0, 100),
      prompt: input.prompt.slice(0, 50000),
      mode: input.mode && ['chat', 'agent', 'team'].includes(input.mode) ? input.mode : 'agent',
      executionMode: isExecutionMode(input.executionMode) ? input.executionMode : 'fast',
      skillIds: Array.isArray(input.skillIds) ? input.skillIds.filter((id) => typeof id === 'string') : [],
      workspace: input.workspace || existing?.workspace || store.getSettings().defaultWorkspace,
      timeHHmm: input.timeHHmm.trim(),
      enabled: input.enabled !== false,
      recipients,
      notificationChannel: channel,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      lastRunAt: existing?.lastRunAt,
      lastStatus: existing?.lastStatus,
      lastSummary: existing?.lastSummary,
    }
    store.saveSchedule(task)
    return store.getSchedules()
  })
  ipcMain.handle('schedule:delete', (_event, id: string) => store.deleteSchedule(id))
  ipcMain.handle('schedule:toggle', (_event, id: string, enabled: boolean) => {
    const task = store.getSchedules().find((item) => item.id === id)
    if (!task) throw new Error('定时任务不存在')
    if (enabled) assertNotificationVerified(store.getSettings(), task.notificationChannel || 'email')
    return store.toggleSchedule(id, enabled)
  })
  ipcMain.handle('schedule:run-now', (_event, id: string) => {
    const task = store.getSchedules().find((item) => item.id === id)
    if (!task) throw new Error('定时任务不存在')
    assertNotificationVerified(store.getSettings(), task.notificationChannel || 'email')
    void context.scheduler.execute(task)
    return { success: true, message: `已开始执行，结果将推送到${notificationChannelNames[task.notificationChannel || 'email']}` }
  })
}
