/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { randomUUID } from 'node:crypto'
import type { Attachment, ScheduledTask } from '../../shared/types'
import type { Store } from './store'
import type { AgentOrchestrator } from '../agent/orchestrator'

const pollIntervalMs = 2000
const runTimeoutMs = 30 * 60 * 1000

export function buildScheduledPrompt(prompt: string): string {
  return `${prompt.trim()}\n\n【定时任务结果整理要求】\n最终答复必须是可直接推送给用户的整理后结果正文，不要描述执行过程、工具调用或仅回复“已完成”。如结果适合表格，请使用 Markdown 文本表格；如生成 Word、Excel、PDF 等文档，最终答复还需包含整理后的结果摘要和文件名称。`
}

export function completedScheduledResult(content: string | undefined, attachments: Attachment[] | undefined): { text: string; attachments: Attachment[] } {
  const result = { text: content?.trim() || '', attachments: attachments || [] }
  if (!result.text && !result.attachments.length) throw new Error('大模型未生成可推送的文本或文档结果')
  return result
}

export async function runScheduledTask(store: Store, orchestrator: AgentOrchestrator, task: ScheduledTask): Promise<{ text: string; attachments: Attachment[] }> {
  const now = Date.now()
  const session = store.createSession({
    id: randomUUID(),
    title: `定时：${task.name}`.slice(0, 38),
    mode: task.mode,
    executionMode: task.executionMode,
    permissionMode: 'ask',
    workspace: task.workspace,
    createdAt: now,
    updatedAt: now,
    messages: [],
    status: 'idle',
  })
  orchestrator.start(session.id, buildScheduledPrompt(task.prompt), task.skillIds.length ? task.skillIds : undefined)
  const deadline = Date.now() + runTimeoutMs
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs))
    const current = store.getSession(session.id)
    if (current.status === 'completed' || current.status === 'failed' || current.status === 'cancelled') {
      const assistant = [...current.messages].reverse().find((message) => message.role === 'assistant')
      if (current.status === 'completed') return completedScheduledResult(assistant?.content, assistant?.attachments)
      throw new Error(assistant?.content || '定时任务执行失败')
    }
  }
  orchestrator.cancel(session.id)
  throw new Error('定时任务执行超时，请缩短任务或检查模型服务')
}
