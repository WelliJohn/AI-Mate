/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { Activity, AgentId, Attachment, Message, RunEvent, RunStatus, Session } from '../../shared/types'
import type { ModelClient, ModelMessage, ModelUsageHandler } from './model'
import { completeWithEmptyRetry } from './model'
import { RunUsageCollector } from './usage'
import type { Store } from '../services/store'
import type { McpManager } from '../services/mcp'
import { ToolExecutor } from './executor'
import { StreamingMessage, type AnswerHoldControl } from './stream-message'
import { runTeam } from './team-runner'
import { trimHistory } from './history'
import { extractDocumentText } from '../tools/extract'
import { DOCUMENT_CONTENT_RULES, executionProfile, USER_FACING_OUTPUT_RULES, DELIVERY_POLICY, AUTONOMY_AND_COMPLETENESS, WORKSPACE_CLARIFICATION_POLICY, STRUCTURED_DELIVERY_RULES } from '../../shared/data'
import { ensureDailyWorkspace, dailyFolderName } from '../services/daily-workspace'
import { isSensitivePath, resolveAuthorizedPath } from '../services/security'
import { extractImageContent, isImageAttachment, ocrImage, shouldIncludeWorkspace, visionImage } from './attachment-content'
import type { PermissionPrompt } from '../services/runtime-permissions'

export { parseTeamPlan } from './team-runner'

export class AgentOrchestrator {
  private controllers = new Map<string, AbortController>()
  private streams = new Map<string, Set<StreamingMessage>>()
  private executor: ToolExecutor

  constructor(private store: Store, mcp: McpManager, private modelFactory: (onUsage?: ModelUsageHandler) => ModelClient, private emit: (event: RunEvent) => void, permissionPrompt?: PermissionPrompt) {
    this.executor = new ToolExecutor(store, mcp, modelFactory, emit, permissionPrompt)
  }

  closeSession(sessionId: string): Session | undefined {
    this.executor.clearSessionPermissions(sessionId)
    if (!this.store.getSessions().some((session) => session.id === sessionId)) return undefined
    return this.store.updateSession(sessionId, (session) => { session.permissionMode = 'ask' })
  }

  start(sessionId: string, input: string, skillIds?: string[], attachments: Attachment[] = []): void {
    const text = input.trim()
    if (!text && !attachments.length) throw new Error('请输入任务内容或上传文件')
    if (text.length > 50000) throw new Error('单次任务内容不能超过 50000 字')
    if (this.controllers.has(sessionId)) throw new Error('当前会话已有任务在运行')
    const session = this.store.getSession(sessionId)
    const runId = randomUUID()
    const controller = new AbortController()
    this.controllers.set(sessionId, controller)
    this.executor.setSkillOverride(runId, skillIds)
    const userMessage: Message = { id: randomUUID(), sessionId, role: 'user', content: text || '请处理上传的文件', attachments, createdAt: Date.now(), status: 'completed' }
    this.store.appendMessage(userMessage)
    this.store.updateSession(sessionId, (current) => {
      current.status = session.mode === 'team' ? 'planning' : 'running'
      current.subtasks = []
      if (current.messages.length <= 1) current.title = (text || attachments[0]?.name || '文件分析任务').replace(/\s+/g, ' ').slice(0, 38)
    })
    this.emit({ type: 'message', sessionId, runId, message: userMessage })
    this.emit({ type: 'status', sessionId, runId, status: session.mode === 'team' ? 'planning' : 'running' })
    void this.execute(sessionId, runId, text || '请处理上传的文件', attachments, controller).finally(() => {
      this.controllers.delete(sessionId)
      this.executor.clearSkillOverride(runId)
      this.executor.clearFiles(runId)
      this.streams.delete(runId)
    })
  }

  regenerate(sessionId: string, messageId: string): Session {
    if (this.controllers.has(sessionId)) throw new Error('当前会话已有任务在运行')
    const session = this.store.getSession(sessionId)
    const target = session.messages.find((message) => message.id === messageId && message.role === 'user')
    if (!target) throw new Error('未找到需要重新生成的原问题')
    const runId = randomUUID()
    const controller = new AbortController()
    const updated = this.store.updateSession(sessionId, (current) => {
      const index = current.messages.findIndex((message) => message.id === messageId)
      current.messages = current.messages.slice(0, index + 1)
      current.status = current.mode === 'team' ? 'planning' : 'running'
      current.subtasks = []
    })
    this.controllers.set(sessionId, controller)
    this.executor.setSkillOverride(runId, undefined)
    this.emit({ type: 'status', sessionId, runId, status: updated.status })
    void this.execute(sessionId, runId, target.content, target.attachments || [], controller).finally(() => {
      this.controllers.delete(sessionId)
      this.executor.clearSkillOverride(runId)
      this.executor.clearFiles(runId)
      this.streams.delete(runId)
    })
    return updated
  }

  cancel(sessionId: string): void { this.controllers.get(sessionId)?.abort(new Error('任务已由用户取消')) }

  private activity(sessionId: string, runId: string, label: string, kind: Activity['kind'], status: Activity['status'], agentId?: AgentId, detail?: string): void {
    const activity = { id: randomUUID(), runId, label, kind, status, agentId, detail, createdAt: Date.now() }
    if (this.store.getSessions().some((session) => session.id === sessionId)) {
      this.store.updateSession(sessionId, (session) => { session.activityLog = [...(session.activityLog || []), activity].slice(-300) })
    }
    this.emit({ type: 'activity', sessionId, runId, activity })
  }

  private message(sessionId: string, runId: string, message: Message): void {
    if (this.store.getSessions().some((session) => session.id === sessionId)) this.store.appendMessage(message)
    this.emit({ type: 'message', sessionId, runId, message })
  }

  private stream(sessionId: string, runId: string, role: 'assistant' | 'agent', agentId?: AgentId): StreamingMessage {
    const stream = new StreamingMessage(sessionId, role, agentId, (message) => this.emit({ type: 'message', sessionId, runId, message }))
    const streams = this.streams.get(runId) || new Set<StreamingMessage>()
    streams.add(stream)
    this.streams.set(runId, streams)
    return stream
  }

  private closeStreams(runId: string): void {
    for (const stream of this.streams.get(runId) || []) {
      if (stream.finished) continue
      const partial = stream.completeImmediately('', 'failed')
      if (partial.content.trim() || partial.reasoning?.trim()) this.message(partial.sessionId, runId, partial)
    }
    this.streams.delete(runId)
  }

  private async prepareInput(sessionId: string, runId: string, input: string, attachments: Attachment[], workspace: string, signal: AbortSignal, onUsage: ModelUsageHandler): Promise<string> {
    if (!attachments.length) return input
    const sections: string[] = []
    let remaining = 40000
    for (const attachment of attachments.slice(0, 10)) {
      const startedAt = Date.now()
      let text = ''
      let method = '文档文本提取'
      let warning = ''
      if (isImageAttachment(attachment.path)) {
        this.activity(sessionId, runId, `正在使用 OCR 识别 ${attachment.name}`, 'tool', 'running')
        const extracted = await extractImageContent(attachment.path, {
          ocr: () => ocrImage(attachment.path, workspace, [workspace], signal),
          vision: () => visionImage(attachment.path, this.modelFactory(onUsage), workspace, signal),
          onFallback: () => this.activity(sessionId, runId, `OCR 未提取到文字，正在使用视觉模型解析 ${attachment.name}`, 'tool', 'running'),
        })
        text = extracted.text
        warning = extracted.warning || ''
        method = extracted.method === 'ocr' ? '本地 OCR' : extracted.method === 'vision' ? '视觉模型解析' : '未能解析'
      } else {
        try { text = await extractDocumentText(attachment.path) } catch (error) { warning = `无法自动提取文本：${error instanceof Error ? error.message : String(error)}` }
      }
      this.store.audit({
        category: 'sandbox', sessionId, runId, tool: 'attachment_preprocess', arguments: { path: attachment.path },
        status: warning ? 'failed' : 'completed', method, duration: Date.now() - startedAt,
        result: warning ? '附件预处理未完全成功' : '附件预处理完成',
      })
      const excerpt = text.slice(0, Math.min(12000, remaining))
      remaining -= excerpt.length
      sections.push(`### ${attachment.name}\n附件路径：${attachment.path}\n提取方式：${method}\n${excerpt || `（${warning || '没有可自动提取的文本，请使用附件读取或 OCR 工具继续处理'}）`}${text.length > excerpt.length ? '\n（内容已截断，可使用附件读取工具继续读取）' : ''}`)
      if (remaining <= 0) break
    }
    const workspacePolicy = shouldIncludeWorkspace(input) ? '用户已明确要求同时使用工作区文件，可以按需读取授权工作区中的其他资料，并与以下附件内容联合分析。' : '默认只依据以下上传附件及其提取内容回答，不要读取、检索或核对工作区中的其他文件。'
    return `${input}\n\n用户在本会话上传了 ${attachments.length} 个文件。${workspacePolicy}回答时不要虚构未读取的信息：\n${sections.join('\n\n')}`
  }

  private settleRunNodes(sessionId: string, runId: string, finalStatus: RunStatus): void {
    const current = this.store.getSessions().find((session) => session.id === sessionId)
    if (!current) return
    const status = finalStatus === 'completed' ? 'completed' as const : 'failed' as const
    const activities = (current.activityLog || []).map((activity) => activity.runId === runId && activity.status === 'running' ? { ...activity, status } : activity)
    const subtasks = (current.subtasks || []).map((task) => task.status === 'running' || task.status === 'queued' ? { ...task, status } : task)
    this.store.updateSession(sessionId, (session) => {
      session.activityLog = activities
      session.subtasks = subtasks
    })
    for (const activity of activities) {
      if (activity.runId === runId) this.emit({ type: 'activity', sessionId, runId, activity })
    }
    if (subtasks.length) this.emit({ type: 'subtasks', sessionId, runId, subtasks })
  }

  private async execute(sessionId: string, runId: string, input: string, attachments: Attachment[], controller: AbortController): Promise<void> {
    let finalStatus: RunStatus = 'completed'
    const usage = new RunUsageCollector()
    try {
      const session = this.store.getSession(sessionId)
      const sourceAttachments = new Map<string, Attachment>()
      for (const message of session.messages) if (message.role === 'user') for (const attachment of message.attachments || []) sourceAttachments.set(attachment.path, attachment)
      for (const attachment of attachments) sourceAttachments.set(attachment.path, attachment)
      const uploaded = [...sourceAttachments.values()].slice(-10)
      const attachmentOnly = uploaded.length > 0 && !shouldIncludeWorkspace(input)
      const rootWorkspace = session.workspace
      for (const attachment of uploaded) {
        if (isSensitivePath(attachment.name) || isSensitivePath(attachment.path)) throw new Error(`${attachment.name} 属于敏感资源，默认禁止交给 Agent 处理`)
        resolveAuthorizedPath(attachment.path, rootWorkspace, [rootWorkspace])
      }
      const daily = session.mode === 'chat' ? rootWorkspace : ensureDailyWorkspace(rootWorkspace)
      const execSession = session.mode === 'chat' ? session : { ...session, workspace: daily }
      this.executor.setRunRoots(runId, [rootWorkspace])
      this.executor.setRunReadFiles(runId, attachmentOnly ? uploaded.map((attachment) => attachment.path) : undefined)
      if (uploaded.length) this.activity(sessionId, runId, `正在解析 ${uploaded.length} 个上传附件`, 'plan', 'running')
      const preparedInput = await this.prepareInput(sessionId, runId, input, uploaded, rootWorkspace, controller.signal, usage.add)
      this.activity(sessionId, runId, session.mode === 'team' ? '协调官正在拆解任务' : uploaded.length ? `已接收 ${uploaded.length} 个文件，正在理解任务` : '正在理解任务并选择技能', 'plan', 'running', session.mode === 'team' ? 'coordinator' : undefined)
      const answer = session.mode === 'chat' ? await this.runChat(session, preparedInput, runId, controller.signal, usage.add) : session.mode === 'agent' ? await this.runSingle(execSession, preparedInput, runId, controller.signal, uploaded.length > 0, usage.add) : await this.runTeam(execSession, preparedInput, runId, controller.signal, uploaded.length > 0, usage.add)
      if (!answer.content.trim()) throw new Error('模型未生成有效结果，请重试')
      const incomplete = this.executor.isRunIncomplete(runId)
      const delivery = await this.executor.finalizeFiles(runId, daily, sessionId, incomplete)
      answer.attachments = delivery.files
      answer.usage = usage.summary()
      this.message(sessionId, runId, answer)
      const detail = incomplete ? `已保留 ${delivery.files.length} 个结果文件和全部中间过程文件，供后续任务继续使用` : `已保留 ${delivery.files.length} 个结果文件，清理 ${delivery.removed} 个中间文件${delivery.failures.length ? `；${delivery.failures.length} 个中间文件清理失败` : ''}`
      this.activity(sessionId, runId, incomplete ? '任务暂未完全完成，过程文件已保留' : '任务已完成', 'system', 'completed', undefined, detail)
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      finalStatus = /取消/.test(text) ? 'cancelled' : 'failed'
      this.closeStreams(runId)
      this.executor.preserveRunFiles(runId, sessionId)
      this.message(sessionId, runId, { id: randomUUID(), sessionId, role: 'assistant', content: `${finalStatus === 'cancelled' ? '任务已停止' : '任务未能完成'}：${text}`, createdAt: Date.now(), status: 'failed', usage: usage.summary() })
      this.activity(sessionId, runId, finalStatus === 'cancelled' ? '任务已取消' : '任务执行失败', 'system', 'failed', undefined, `${text}；中间过程文件已保留`)
    } finally {
      this.settleRunNodes(sessionId, runId, finalStatus)
      if (this.store.getSessions().some((session) => session.id === sessionId)) this.store.updateSession(sessionId, (session) => { session.status = finalStatus })
      this.store.flush()
      this.emit({ type: 'done', sessionId, runId, status: finalStatus })
    }
  }

  private history(session: Session): ModelMessage[] {
    const profile = executionProfile(session.executionMode)
    const usable = session.messages.filter((message) => message.status !== 'failed')
    return trimHistory(usable, profile.historyLimit, profile.historyTokenBudget).map((message) => ({ role: message.role === 'user' ? 'user' : 'assistant', content: message.content }))
  }

  private async runChat(session: Session, input: string, runId: string, signal: AbortSignal, onUsage: ModelUsageHandler): Promise<Message> {
    const stream = this.stream(session.id, runId, 'assistant')
    const profile = executionProfile(session.executionMode)
    const messages: ModelMessage[] = [{ role: 'system', content: `你是 AI Mate 的企业工作助手。当前为对话模式，结合用户上传资料进行分析、问答和规划，不声称已执行任何文件或系统操作。\n${profile.instructions}\n${AUTONOMY_AND_COMPLETENESS}\n${DELIVERY_POLICY}\n${USER_FACING_OUTPUT_RULES}` }, ...this.history(session).slice(0, -1), { role: 'user', content: input }]
    const result = await completeWithEmptyRetry(this.modelFactory(onUsage), messages, signal, { retries: profile.emptyRetries, timeoutMs: profile.timeoutMs, onStream: stream.onStream, executionMode: session.executionMode, onRetry: (attempt) => this.activity(session.id, runId, '模型返回为空，正在自动重试', 'system', 'running', undefined, `第 ${attempt} 次空结果重试`) })
    return stream.complete(result.content)
  }

  private async runSingle(session: Session, input: string, runId: string, signal: AbortSignal, hasUploadedFiles: boolean, onUsage: ModelUsageHandler): Promise<Message> {
    const tools = await this.executor.availableTools(session, undefined, runId)
    const workspaceRule = this.executor.isAttachmentOnly(runId) ? `当前输出目录：${session.workspace}，仅用于保存任务结果。本次默认只读取用户上传附件，不得读取工作区根目录、历史日期文件夹或其他未上传文件。` : `当前工作目录：${session.workspace}（当天日期文件夹 ${dailyFolderName()}，本次任务产出的文件默认保存到此目录）。工作区根目录为 ${path.dirname(session.workspace)}，可读取根目录及历史日期文件夹中的资料。`
    const clarificationRule = hasUploadedFiles ? '' : `\n${WORKSPACE_CLARIFICATION_POLICY}`
    const system = `你是 AI Mate 的任务执行 Agent，直接完成用户目标，而不只是提供建议。\n${executionProfile(session.executionMode).instructions}\n${workspaceRule}${clarificationRule}\n可用技能如下：\n${this.executor.skillInstructions(runId)}\n规则：文件必须限制在工作区；仅在用户明确要求成品文件时才调用 create_document 等工具生成文档，普通问答直接用文字回复；完成后说明交付物路径和验证结果。不要伪造工具执行结果。\n${AUTONOMY_AND_COMPLETENESS}\n${DELIVERY_POLICY}\n${DOCUMENT_CONTENT_RULES}\n${STRUCTURED_DELIVERY_RULES}\n${USER_FACING_OUTPUT_RULES}`
    const stream = this.stream(session.id, runId, 'assistant')
    const holdControl: AnswerHoldControl = {
      holdAnswer: () => stream.holdAnswer(),
      commitHeldAnswer: () => stream.commitHeldAnswer(),
      archiveHeldAnswer: () => stream.archiveHeldAnswer(),
    }
    const result = await this.executor.run(session, runId, [{ role: 'system', content: system }, ...this.history(session).slice(0, -1), { role: 'user', content: input }], tools, signal, undefined, stream.onStream, onUsage, holdControl)
    return stream.complete(result)
  }

  private async runTeam(session: Session, input: string, runId: string, signal: AbortSignal, hasUploadedFiles: boolean, onUsage: ModelUsageHandler): Promise<Message> {
    return runTeam(session, input, runId, signal, {
      hasUploadedFiles,
      store: this.store,
      executor: this.executor,
      modelFactory: () => this.modelFactory(onUsage),
      onUsage,
      emit: this.emit,
      stream: (id, run, role, agentId) => this.stream(id, run, role, agentId),
      activity: (...args) => this.activity(...args),
      message: (...args) => this.message(...args),
    })
  }
}
