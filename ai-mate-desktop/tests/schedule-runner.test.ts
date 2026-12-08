/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildScheduledPrompt, completedScheduledResult, runScheduledTask } from '../src/main/services/schedule-runner'
import { Store } from '../src/main/services/store'
import type { AgentOrchestrator } from '../src/main/agent/orchestrator'
import type { Attachment, ScheduledTask } from '../src/shared/types'

const document: Attachment = { id: 'file-1', name: 'AI 周报.docx', path: '/workspace/AI 周报.docx', size: 1024, extension: 'docx', createdAt: 1 }

let root = ''
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-schedule-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

const scheduledTask: ScheduledTask = {
  id: 'task-1',
  name: '每日 AI 简报',
  prompt: '整理今天的 AI 新闻',
  timeHHmm: '09:00',
  enabled: true,
  mode: 'agent',
  executionMode: 'balanced',
  workspace: '',
  skillIds: [],
  recipients: [],
  notificationChannel: 'email',
  createdAt: 1,
  updatedAt: 1,
}

describe('scheduled model result preparation', () => {
  it('asks the model for a deliverable result instead of execution logs', () => {
    const prompt = buildScheduledPrompt('整理今天的 AI 新闻')

    expect(prompt).toContain('整理今天的 AI 新闻')
    expect(prompt).toContain('整理后结果正文')
    expect(prompt).toContain('不要描述执行过程、工具调用')
    expect(prompt).toContain('Markdown 文本表格')
    expect(prompt).toContain('结果摘要和文件名称')
  })

  it('preserves the model text table and generated documents', () => {
    const table = '| 项目 | 结果 |\n| --- | --- |\n| AI 新闻 | 5 条 |'
    const result = completedScheduledResult(`  ${table}\n`, [document])

    expect(result.text).toBe(table)
    expect(result.attachments).toEqual([document])
  })

  it('allows a document-only email result but rejects an empty result', () => {
    expect(completedScheduledResult('', [document])).toEqual({ text: '', attachments: [document] })
    expect(() => completedScheduledResult('  ', [])).toThrow('大模型未生成可推送的文本或文档结果')
    expect(() => completedScheduledResult(undefined, undefined)).toThrow('大模型未生成可推送的文本或文档结果')
  })

  it('runs scheduled tasks with the default workspace permission boundary', async () => {
    const store = new Store(root)
    const started: Array<{ sessionId: string; permissionMode: string }> = []
    const orchestrator = {
      start(sessionId: string) {
        const session = store.getSession(sessionId)
        started.push({ sessionId, permissionMode: session.permissionMode || 'ask' })
        store.updateSession(sessionId, (current) => {
          current.status = 'completed'
          current.messages.push({ id: 'assistant-1', sessionId, role: 'assistant', content: '定时任务结果正文', attachments: [], createdAt: Date.now(), status: 'completed' })
        })
      },
      cancel() {},
    } as unknown as AgentOrchestrator

    const result = await runScheduledTask(store, orchestrator, { ...scheduledTask, workspace: store.defaultWorkspace })

    expect(started).toHaveLength(1)
    expect(store.getSession(started[0].sessionId).permissionMode).toBe('ask')
    expect(result.text).toBe('定时任务结果正文')
  })
})
