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
import { AGENTS, DOCUMENT_CONTENT_RULES, executionProfile, USER_FACING_OUTPUT_RULES, DELIVERY_POLICY, AUTONOMY_AND_COMPLETENESS, WORKSPACE_CLARIFICATION_POLICY } from '../../shared/data'
import { dailyFolderName } from '../services/daily-workspace'
import type { Activity, AgentId, Message, RunEvent, Session, Subtask } from '../../shared/types'
import type { ModelClient, ModelUsageHandler } from './model'
import { completeWithEmptyRetry } from './model'
import type { Store } from '../services/store'
import type { ToolExecutor } from './executor'
import type { StreamingMessage } from './stream-message'

const ROLE_PROMPTS: Record<AgentId, string> = {
  coordinator: '你是任务协调官。你负责理解目标、整合专家成果、消除重复和矛盾，形成最终可交付结果。你不能直接操作文件。',
  researcher: '你是研究专家。优先检索授权工作区资料，区分事实、推断和建议，不虚构来源。输出关键发现及依据。',
  analyst: '你是分析专家。负责数据、趋势、异常和结构化分析，需要时生成 Excel 交付物。',
  writer: '你是文档专家。负责结构、表达和实际办公文档生成，交付物应可直接使用。',
  developer: '你是开发专家。先阅读项目约定和相关代码，实施完整且最小的修改，再运行适当检查。',
  reviewer: '你是质量专家。独立对照用户目标审查其它结果，指出遗漏、风险和具体修复建议。',
}

interface TeamContext {
  hasUploadedFiles: boolean
  store: Store
  executor: ToolExecutor
  modelFactory: () => ModelClient
  onUsage?: ModelUsageHandler
  emit: (event: RunEvent) => void
  stream: (sessionId: string, runId: string, role: 'assistant' | 'agent', agentId?: AgentId) => StreamingMessage
  activity: (sessionId: string, runId: string, label: string, kind: Activity['kind'], status: Activity['status'], agentId?: AgentId, detail?: string) => void
  message: (sessionId: string, runId: string, message: Message) => void
}

export function parseTeamPlan(content: string, enabled: AgentId[]): Array<{ title: string; description: string; agentId: AgentId }> {
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('协调官未返回有效的任务拆解，请重试')
  let parsed: { subtasks?: Array<{ title?: unknown; description?: unknown; agent?: unknown }> }
  try { parsed = JSON.parse(cleaned.slice(start, end + 1)) } catch { throw new Error('协调官返回的任务拆解不是有效 JSON，请重试') }
  if (!Array.isArray(parsed.subtasks) || parsed.subtasks.length < 2 || parsed.subtasks.length > 4) throw new Error('团队任务必须拆解为 2 至 4 个子任务')
  const allowed: AgentId[] = enabled.filter((id) => id !== 'coordinator')
  if (!allowed.length) throw new Error('请至少启用一位专业 Agent')
  return parsed.subtasks.map((task, index) => {
    if (typeof task.title !== 'string' || typeof task.description !== 'string' || !task.title.trim() || !task.description.trim()) throw new Error('任务拆解缺少标题或说明')
    const requested = String(task.agent || '') as AgentId
    return { title: task.title.slice(0, 120), description: task.description.slice(0, 10000), agentId: allowed.includes(requested) ? requested : allowed[index % allowed.length] }
  })
}

function parseTeamClarification(content: string): string | undefined {
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as { clarification?: unknown }
    return typeof parsed.clarification === 'string' && parsed.clarification.trim() ? parsed.clarification.trim().slice(0, 500) : undefined
  } catch {
    return undefined
  }
}

export async function runTeam(session: Session, input: string, runId: string, signal: AbortSignal, context: TeamContext): Promise<Message> {
  const { store, executor, modelFactory, emit, activity, message } = context
  const settings = store.getSettings()
  const profile = executionProfile(session.executionMode)
  const clarificationRule = context.hasUploadedFiles ? '' : `\n${WORKSPACE_CLARIFICATION_POLICY}\n如果需要用户确认，只输出 {"clarification":"一句确认问题"}，不要拆解任务；不需要确认时正常输出 subtasks。`
  const planResult = await completeWithEmptyRetry(modelFactory(), [{ role: 'system', content: `你是企业 Agent 团队的协调官。把复杂目标拆为 2 至 4 个可以并行执行、职责清晰且避免重复的子任务。只输出 JSON，格式为 {"subtasks":[{"title":"...","description":"...","agent":"researcher|analyst|writer|developer|reviewer"}]}。至少包含一位研究/分析角色和一位文档/审查角色；开发任务必须包含 developer。子任务描述包含具体输入、预期输出及验收标准。不要调用工具。${clarificationRule}` }, { role: 'user', content: input }], signal, { json: true, retries: profile.emptyRetries, timeoutMs: profile.timeoutMs, executionMode: session.executionMode, hint: '上一次没有返回有效的任务拆解 JSON。请严格按要求只输出一个 JSON 对象，包含 2 至 4 个 subtasks；需要用户确认时则只包含 clarification，不要返回空内容。' })
  const clarification = parseTeamClarification(planResult.content)
  if (clarification) {
    const stream = context.stream(session.id, runId, 'assistant', 'coordinator')
    return stream.complete(clarification)
  }
  const plans = parseTeamPlan(planResult.content, settings.enabledAgents)
  const subtasks: Subtask[] = plans.map((plan) => ({ id: randomUUID(), ...plan, status: 'queued' }))
  const publish = () => {
    if (store.getSessions().some((item) => item.id === session.id)) store.updateSession(session.id, (current) => { current.subtasks = structuredClone(subtasks) })
    emit({ type: 'subtasks', sessionId: session.id, runId, subtasks: structuredClone(subtasks) })
  }
  publish()
  store.updateSession(session.id, (current) => { current.status = 'running' })
  emit({ type: 'status', sessionId: session.id, runId, status: 'running' })
  activity(session.id, runId, `已拆解为 ${subtasks.length} 个子任务，开始并行协作`, 'plan', 'completed', 'coordinator')
  let cursor = 0
  const worker = async (): Promise<void> => {
    while (cursor < subtasks.length) {
      const task = subtasks[cursor++]
      if (signal.aborted) throw new Error('任务已取消')
      task.status = 'running'
      publish()
      activity(session.id, runId, task.title, 'agent', 'running', task.agentId, AGENTS.find((agent) => agent.id === task.agentId)?.name)
      const stream = context.stream(session.id, runId, 'agent', task.agentId)
      try {
        const tools = await executor.availableTools(session, task.agentId, runId)
        const definition = AGENTS.find((agent) => agent.id === task.agentId)
        const workspaceRule = executor.isAttachmentOnly(runId) ? `共享输出目录：${session.workspace}，仅用于保存任务结果。本次默认只读取用户上传附件，不得读取工作区根目录、历史日期文件夹或其他未上传文件。` : `共享工作目录：${session.workspace}（当天日期文件夹 ${dailyFolderName()}，本次任务产出默认保存到此目录）。工作区根目录为 ${path.dirname(session.workspace)}，可读取根目录及历史日期文件夹中的资料。`
        const prompt = `${ROLE_PROMPTS[task.agentId]}\n${profile.instructions}\n你是「${definition?.name}」，与多位专家并行处理同一用户目标。只负责你的子任务，不等待其他成员。\n${workspaceRule}\n组合技能约束：\n${executor.skillInstructions(runId)}\n用户总目标：${input}\n你的子任务：${task.description}\n输出应具体、完整，可供协调官直接整合。仅在用户明确要求成品文件时才调用工具生成文档，其余情况直接输出文字成果。\n${AUTONOMY_AND_COMPLETENESS}\n${DELIVERY_POLICY}\n${DOCUMENT_CONTENT_RULES}\n${USER_FACING_OUTPUT_RULES}`
        task.result = await executor.run(session, runId, [{ role: 'system', content: prompt }, { role: 'user', content: task.description }], tools, signal, task.agentId, stream.onStream, context.onUsage)
        task.status = 'completed'
        message(session.id, runId, await stream.complete(task.result))
        activity(session.id, runId, task.title, 'agent', 'completed', task.agentId)
      } catch (error) {
        task.status = 'failed'
        task.result = error instanceof Error ? error.message : String(error)
        activity(session.id, runId, task.title, 'agent', 'failed', task.agentId, task.result)
        throw error
      } finally { publish() }
    }
  }
  const results = await Promise.allSettled(Array.from({ length: Math.max(1, Math.min(settings.concurrency, subtasks.length)) }, () => worker()))
  const failure = results.find((result) => result.status === 'rejected') as PromiseRejectedResult | undefined
  if (failure) throw failure.reason
  if (signal.aborted) throw new Error('任务已取消')
  activity(session.id, runId, '协调官正在汇总专家成果', 'plan', 'running', 'coordinator')
  const stream = context.stream(session.id, runId, 'assistant', 'coordinator')
  const synthesis = await completeWithEmptyRetry(modelFactory(), [{ role: 'system', content: `${ROLE_PROMPTS.coordinator}\n${profile.instructions}\n对照用户原始目标整合全部专家成果，去重并解决冲突。若专家已生成文件，列出准确路径；若仍有缺口，明确说明，不能虚构已完成。输出「目标完成情况」「核心成果」「交付物」「风险与后续建议」。\n${USER_FACING_OUTPUT_RULES}` }, { role: 'user', content: `用户目标：${input}\n\n专家成果：\n${subtasks.map((task) => `## ${task.title}（${task.agentId}）\n${task.result}`).join('\n\n')}` }], signal, { retries: profile.emptyRetries, timeoutMs: profile.timeoutMs, onStream: stream.onStream, executionMode: session.executionMode })
  return stream.complete(synthesis.content)
}
