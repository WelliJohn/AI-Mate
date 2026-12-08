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
import { DEFAULT_WORKFLOWS } from '../../shared/data'
import type { AgentMode, AppSettings, CredentialState, ExecutionMode, McpServerConfig, Message, ProviderSettings, Session, SkillDefinition, Workflow, ScheduledTask } from '../../shared/types'
import { DEFAULT_EXECUTION_MODE, isExecutionMode } from '../../shared/data'
import { loadBundledSkills } from './bundled-skills'
import { insideRoot } from './security'
import { AI_MATE_PROVIDER_NAME } from '../../shared/providers'

export class Store {
  readonly root: string
  readonly defaultWorkspace: string
  private cache = new Map<string, unknown>()
  private bundledSkills: SkillDefinition[]
  private sessionsFlushTimer: NodeJS.Timeout | undefined
  private static readonly sessionsFlushDelayMs = 150

  constructor(root: string, bundledSkills: SkillDefinition[] = loadBundledSkills()) {
    this.root = root
    this.bundledSkills = bundledSkills
    this.defaultWorkspace = path.join(root, 'workspace')
    fs.mkdirSync(this.defaultWorkspace, { recursive: true })
    this.ensure('settings.json', this.defaultSettings())
    this.ensure('sessions.json', [])
    this.ensure('workflows.json', DEFAULT_WORKFLOWS)
    this.ensure('skills.json', this.bundledSkills)
    this.ensure('builtin-skill-deletions.json', [])
    this.ensure('mcp.json', [])
    this.ensure('credentials.json', [])
    this.ensure('schedules.json', [])
    const sessions = this.read<Session[]>('sessions.json', [])
    if (sessions.some((session) => session.status === 'running' || session.status === 'planning' || session.mode === 'chat' || session.permissionMode === 'full' || !isExecutionMode(session.executionMode))) {
      this.writeSessionsNow(sessions.map((session) => ({
        ...session,
        mode: session.mode === 'chat' ? 'agent' as const : session.mode,
        executionMode: isExecutionMode(session.executionMode) ? session.executionMode : DEFAULT_EXECUTION_MODE,
        permissionMode: session.permissionMode === 'full' ? 'ask' as const : session.permissionMode,
        status: session.status === 'running' || session.status === 'planning' ? 'cancelled' as const : session.status,
      })))
    }
  }

  private defaultSettings(): AppSettings {
    return {
      // 未配置 Provider 前的占位；ProviderStore 激活项会在启动时同步覆盖。
      provider: {
        name: AI_MATE_PROVIDER_NAME,
        baseURL: '',
        model: '',
        hasApiKey: false,
        temperature: 0.3,
        maxTokens: 4096,
      },
      defaultWorkspace: this.defaultWorkspace,
      workspaceRoots: [this.defaultWorkspace],
      concurrency: 3,
      maxSteps: 150,
      documentFontScale: 1.1,
      uiFontSize: 'standard',
      debugLogging: false,
      allowShell: false,
      telemetry: false,
      redactPII: true,
      enabledAgents: ['coordinator', 'researcher', 'analyst', 'writer', 'developer', 'reviewer'],
      email: {
        smtpHost: '',
        smtpPort: 465,
        secure: true,
        user: '',
        hasPassword: false,
        from: '',
        recipients: [],
      },
      dingtalk: { hasWebhook: false, hasSecret: false },
      feishu: { hasWebhook: false, hasSecret: false },
    }
  }

  private file(name: string): string {
    return path.join(this.root, name)
  }

  private ensure(name: string, value: unknown): void {
    if (!fs.existsSync(this.file(name))) this.write(name, value)
  }

  private read<T>(name: string, fallback: T): T {
    if (this.cache.has(name)) return structuredClone(this.cache.get(name) as T)
    try {
      const value = JSON.parse(fs.readFileSync(this.file(name), 'utf8')) as T
      this.cache.set(name, value)
      return structuredClone(value)
    } catch {
      return structuredClone(fallback)
    }
  }

  private write<T>(name: string, value: T): T {
    fs.mkdirSync(this.root, { recursive: true })
    const temporary = `${this.file(name)}.${process.pid}.tmp`
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 })
    fs.renameSync(temporary, this.file(name))
    this.cache.set(name, structuredClone(value))
    return structuredClone(value)
  }

  private writeSessionsNow(sessions: Session[]): Session[] {
    if (this.sessionsFlushTimer) {
      clearTimeout(this.sessionsFlushTimer)
      this.sessionsFlushTimer = undefined
    }
    return this.write('sessions.json', sessions)
  }

  private writeSessionsDeferred(sessions: Session[]): Session[] {
    this.cache.set('sessions.json', structuredClone(sessions))
    if (this.sessionsFlushTimer) clearTimeout(this.sessionsFlushTimer)
    this.sessionsFlushTimer = setTimeout(() => {
      this.sessionsFlushTimer = undefined
      const current = this.cache.get('sessions.json') as Session[] | undefined
      if (current) this.write('sessions.json', current)
    }, Store.sessionsFlushDelayMs)
    return structuredClone(sessions)
  }

  flush(): void {
    if (!this.sessionsFlushTimer) return
    clearTimeout(this.sessionsFlushTimer)
    this.sessionsFlushTimer = undefined
    const current = this.cache.get('sessions.json') as Session[] | undefined
    if (current) this.write('sessions.json', current)
  }

  getSettings(): AppSettings {
    const defaults = this.defaultSettings()
    const current = this.read<AppSettings>('settings.json', defaults)
    const defaultWorkspace = current.defaultWorkspace && fs.existsSync(current.defaultWorkspace) ? current.defaultWorkspace : this.defaultWorkspace
    return {
      ...defaults,
      ...current,
      defaultWorkspace,
      maxSteps: [12, 20, 40].includes(current.maxSteps) ? defaults.maxSteps : current.maxSteps || defaults.maxSteps,
      documentFontScale: Math.max(1, Math.min(1.5, Number(current.documentFontScale) || defaults.documentFontScale)),
      uiFontSize: ['standard', 'large', 'xlarge'].includes(current.uiFontSize) ? current.uiFontSize : defaults.uiFontSize,
      provider: { ...defaults.provider, ...current.provider },
      workspaceRoots: [...new Set([this.defaultWorkspace, defaultWorkspace, ...(current.workspaceRoots || [])])],
      email: {
        ...defaults.email,
        ...(current.email || {}),
        recipients: Array.isArray(current.email?.recipients) ? current.email.recipients : defaults.email.recipients,
        hasPassword: Boolean(current.email?.passwordEncrypted),
      },
      dingtalk: {
        ...defaults.dingtalk,
        ...(current.dingtalk || {}),
        hasWebhook: Boolean(current.dingtalk?.webhookEncrypted),
        hasSecret: Boolean(current.dingtalk?.secretEncrypted),
      },
      feishu: {
        ...defaults.feishu,
        ...(current.feishu || {}),
        hasWebhook: Boolean(current.feishu?.webhookEncrypted),
        hasSecret: Boolean(current.feishu?.secretEncrypted),
      },
    }
  }

  /** 由 ProviderStore 调用：把激活 provider 的运行时镜像写回 settings，供既有 Agent 管线消费。 */
  syncActiveProvider(provider: ProviderSettings): AppSettings {
    const current = this.getSettings()
    return this.saveSettings({ ...current, provider })
  }

  saveSettings(settings: AppSettings): AppSettings {
    const defaultWorkspace = settings.defaultWorkspace || this.defaultWorkspace
    const next: AppSettings = {
      ...settings,
      defaultWorkspace,
      workspaceRoots: [...new Set([this.defaultWorkspace, defaultWorkspace, ...settings.workspaceRoots])],
      provider: {
        ...settings.provider,
        hasApiKey: Boolean(settings.provider.hasApiKey),
      },
    }
    return this.write('settings.json', next)
  }

  getSessions(): Session[] {
    return this.read<Session[]>('sessions.json', []).sort((a, b) => b.updatedAt - a.updatedAt)
  }

  getSession(id: string): Session {
    const session = this.getSessions().find((item) => item.id === id)
    if (!session) throw new Error('会话不存在或已删除')
    return session
  }

  createSessionForMode(mode: AgentMode, executionMode: ExecutionMode = DEFAULT_EXECUTION_MODE): Session {
    const now = Date.now()
    const configured = this.getSettings().defaultWorkspace
    const workspace = configured && fs.existsSync(configured) ? configured : this.defaultWorkspace
    return this.createSession({ id: randomUUID(), title: '新任务', mode, executionMode, workspace, createdAt: now, updatedAt: now, messages: [], status: 'idle' })
  }

  createSession(session: Session): Session {
    const sessions = this.getSessions()
    const next = { ...session, executionMode: isExecutionMode(session.executionMode) ? session.executionMode : DEFAULT_EXECUTION_MODE, permissionMode: session.permissionMode === 'full' ? 'full' as const : 'ask' as const }
    sessions.unshift(next)
    this.writeSessionsNow(sessions)
    return next
  }

  updateSession(id: string, update: (session: Session) => void): Session {
    const sessions = this.read<Session[]>('sessions.json', [])
    const session = sessions.find((item) => item.id === id)
    if (!session) throw new Error('会话不存在或已删除')
    update(session)
    session.updatedAt = Date.now()
    this.writeSessionsDeferred(sessions)
    return structuredClone(session)
  }

  deleteSession(id: string): void {
    this.writeSessionsNow(this.getSessions().filter((item) => item.id !== id))
  }

  appendMessage(message: Message): void {
    this.updateSession(message.sessionId, (session) => {
      const index = session.messages.findIndex((item) => item.id === message.id)
      if (index >= 0) session.messages[index] = message
      else session.messages.push(message)
    })
  }

  getSkills(): SkillDefinition[] {
    const saved = this.read<SkillDefinition[]>('skills.json', this.bundledSkills)
    const deleted = new Set(this.read<string[]>('builtin-skill-deletions.json', []))
    const custom = saved.filter((skill) => !skill.builtin && !this.bundledSkills.some((builtin) => builtin.id === skill.id))
    const builtins: SkillDefinition[] = this.bundledSkills.filter((builtin) => !deleted.has(builtin.id)).map((builtin) => {
      const current = saved.find((item) => item.id === builtin.id)
      return {
        ...builtin,
        enabled: current?.enabled ?? builtin.enabled,
        customCategory: current?.customCategory ?? builtin.customCategory,
        group: current?.group ?? builtin.group,
        builtin: true,
      }
    })
    return builtins.concat(custom)
  }

  saveSkills(skills: SkillDefinition[]): SkillDefinition[] {
    return this.write('skills.json', skills)
  }

  organizeSkills(ids: string[], organization: { customCategory?: string | null; group?: string | null }): SkillDefinition[] {
    const targets = new Set(ids)
    const clean = (value: string | null | undefined) => value === null ? '' : value?.trim().slice(0, 50) || ''
    const next = this.getSkills().map((skill) => targets.has(skill.id) ? {
      ...skill,
      ...(organization.customCategory !== undefined ? { customCategory: clean(organization.customCategory) } : {}),
      ...(organization.group !== undefined ? { group: clean(organization.group) } : {}),
    } : skill)
    this.saveSkills(next)
    return this.getSkills()
  }

  async deleteSkill(id: string): Promise<SkillDefinition[]> {
    const skill = this.getSkills().find((item) => item.id === id)
    if (!skill) throw new Error('技能不存在')
    if (skill.builtin) throw new Error('系统内嵌技能不可删除，仅可在技能中心停用或启用')
    if (skill.resourcesPath) {
      const packageRoot = path.resolve(this.root, 'skill-packages')
      const resource = path.resolve(skill.resourcesPath)
      if (path.dirname(resource) !== packageRoot || !insideRoot(resource, packageRoot)) throw new Error('技能资源目录无效，未执行删除')
      await fs.promises.rm(resource, { recursive: true, force: true })
    }
    this.saveSkills(this.getSkills().filter((item) => item.id !== id))
    this.saveWorkflows(this.getWorkflows().map((workflow) => ({ ...workflow, skills: workflow.skills.filter((skillId) => skillId !== id) })))
    return this.getSkills()
  }

  restoreBuiltinSkills(): SkillDefinition[] {
    this.write('builtin-skill-deletions.json', [])
    return this.getSkills()
  }

  getWorkflows(): Workflow[] {
    const saved = this.read<Workflow[]>('workflows.json', DEFAULT_WORKFLOWS)
    const customs = saved.filter((workflow) => !DEFAULT_WORKFLOWS.some((item) => item.id === workflow.id))
    return [...DEFAULT_WORKFLOWS.map((item) => saved.find((candidate) => candidate.id === item.id) || item), ...customs]
  }

  saveWorkflows(workflows: Workflow[]): Workflow[] {
    return this.write('workflows.json', workflows)
  }

  getMcpServers(): McpServerConfig[] {
    return this.read<McpServerConfig[]>('mcp.json', [])
  }

  saveMcpServers(servers: McpServerConfig[]): McpServerConfig[] {
    return this.write('mcp.json', servers)
  }

  getCredentialStates(): CredentialState[] {
    return this.read<CredentialState[]>('credentials.json', [])
  }

  saveCredentialStates(states: CredentialState[]): CredentialState[] {
    return this.write('credentials.json', states)
  }

  getSchedules(): ScheduledTask[] {
    return this.read<ScheduledTask[]>('schedules.json', []).sort((a, b) => b.createdAt - a.createdAt)
  }

  saveSchedule(task: ScheduledTask): ScheduledTask[] {
    const schedules = this.getSchedules().filter((item) => item.id !== task.id)
    schedules.unshift(task)
    return this.write('schedules.json', schedules)
  }

  deleteSchedule(id: string): ScheduledTask[] {
    return this.write('schedules.json', this.getSchedules().filter((item) => item.id !== id))
  }

  toggleSchedule(id: string, enabled: boolean): ScheduledTask[] {
    const schedules = this.getSchedules().map((item) => item.id === id ? { ...item, enabled, updatedAt: Date.now() } : item)
    return this.write('schedules.json', schedules)
  }

  updateScheduleRun(id: string, info: { lastRunAt: number; lastStatus: 'completed' | 'failed'; lastSummary?: string }): void {
    const schedules = this.getSchedules().map((item) => item.id === id ? { ...item, ...info } : item)
    this.write('schedules.json', schedules)
  }

  audit(entry: Record<string, unknown>): void {
    const target = this.file('audit.jsonl')
    fs.appendFileSync(target, `${JSON.stringify({ timestamp: new Date().toISOString(), ...entry })}\n`, { mode: 0o600 })
  }

  getAuditPath(): string {
    const target = this.file('audit.jsonl')
    if (!fs.existsSync(target)) fs.writeFileSync(target, '', { mode: 0o600 })
    return target
  }
}
