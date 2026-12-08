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
import { parseTeamPlan, AgentOrchestrator } from '../src/main/agent/orchestrator'
import { dailyFolderName } from '../src/main/services/daily-workspace'
import type { ModelClient, ModelMessage, ModelUsageHandler } from '../src/main/agent/model'
import { Store } from '../src/main/services/store'
import { McpManager } from '../src/main/services/mcp'
import type { RunEvent } from '../src/shared/types'

let root = ''
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-orchestrator-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true   })
})

async function waitForDone(events: RunEvent[], count = 1): Promise<void> {
  const timeout = Date.now() + 15000
  while (events.filter((event) => event.type === 'done').length < count) {
    if (Date.now() > timeout) throw new Error('execution timeout')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('file delivery', () => {
  it('cleans only new intermediate files and attaches result files to the final answer', async () => {
    const store = new Store(root)
    const now = Date.now()
    store.createSession({ id: 'session', title: '生成报告', mode: 'agent', workspace: store.defaultWorkspace, createdAt: now, updatedAt: now, messages: [], status: 'idle' })
    const existing = path.join(store.defaultWorkspace, 'existing.txt')
    fs.writeFileSync(existing, '原始内容')
    let step = 0
    const fake = {
      complete: async () => {
        step += 1
        if (step === 1) return { content: '', toolCalls: [{ id: 'write-existing', name: 'write_file', arguments: { path: existing, content: '保留更新后的内容', purpose: 'intermediate' } }] }
        if (step === 2) return { content: '', toolCalls: [{ id: 'write-temp', name: 'write_file', arguments: { path: 'temporary.py', content: 'print("temporary")', purpose: 'intermediate' } }] }
        if (step === 3) return { content: '', toolCalls: [{ id: 'write-result', name: 'write_file', arguments: { path: 'summary.txt', content: '最终摘要', purpose: 'result' } }] }
        if (step === 4) return { content: '', toolCalls: [{ id: 'create-report', name: 'create_document', arguments: { title: '最终报告', filename: 'report.md', format: 'md', sections: [{ heading: '结论', content: '已完成' }] } }] }
        return { content: '报告已生成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const events: RunEvent[] = []
    const orchestrator = new AgentOrchestrator(store, new McpManager(), () => fake, (event) => events.push(event))
    orchestrator.start('session', '生成最终报告')
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('execution timeout')), 5000)
      const check = () => {
        if (events.some((event) => event.type === 'done')) { clearTimeout(timeout); resolve() }
        else setTimeout(check, 10)
      }
      check()
    })
    expect(store.getSession('session').status).toBe('completed')
    expect(fs.readFileSync(existing, 'utf8')).toBe('保留更新后的内容')
    expect(fs.existsSync(path.join(store.defaultWorkspace, 'temporary.py'))).toBe(false)
    const final = store.getSession('session').messages.at(-1)
    expect(final?.attachments?.map((file) => file.name)).toEqual(['report.md', 'summary.txt'])
    expect(final?.attachments?.every((file) => fs.existsSync(file.path))).toBe(true)
  })
  it('writes task outputs into the current date folder and reads workspace root files', async () => {
    const store = new Store(root)
    const now = Date.now()
    store.createSession({ id: 'session', title: '日期目录', mode: 'agent', workspace: store.defaultWorkspace, createdAt: now, updatedAt: now, messages: [], status: 'idle' })
    fs.writeFileSync(path.join(store.defaultWorkspace, 'history.txt'), '历史资料')
    let step = 0
    const fake = {
      complete: async () => {
        step += 1
        if (step === 1) return { content: '', toolCalls: [{ id: 'read-history', name: 'read_file', arguments: { path: path.join(store.defaultWorkspace, 'history.txt') } }] }
        if (step === 2) return { content: '', toolCalls: [{ id: 'write-out', name: 'write_file', arguments: { path: 'daily-report.txt', content: '当天产出', purpose: 'result' } }] }
        return { content: '已完成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const events: RunEvent[] = []
    const orchestrator = new AgentOrchestrator(store, new McpManager(), () => fake, (event) => events.push(event))
    orchestrator.start('session', '处理工作区资料')
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('execution timeout')), 5000)
      const check = () => {
        if (events.some((event) => event.type === 'done')) { clearTimeout(timeout); resolve() }
        else setTimeout(check, 10)
      }
      check()
    })
    const daily = path.join(store.defaultWorkspace, dailyFolderName())
    expect(fs.existsSync(daily)).toBe(true)
    expect(fs.readFileSync(path.join(daily, 'daily-report.txt'), 'utf8')).toBe('当天产出')
    expect(fs.existsSync(path.join(store.defaultWorkspace, 'daily-report.txt'))).toBe(false)
    const final = store.getSession('session').messages.at(-1)
    expect(final?.attachments?.[0]?.path).toBe(path.join(daily, 'daily-report.txt'))
  })
  it('asks for confirmation when no attachments and workspace relevance is unclear', async () => {
    const store = new Store(root)
    const now = Date.now()
    store.createSession({ id: 'session', title: '工作区确认', mode: 'agent', workspace: store.defaultWorkspace, createdAt: now, updatedAt: now, messages: [], status: 'idle' })
    let calls = 0
    let system = ''
    const question = '我没有在工作区找到与这个问题明确相关的资料。你希望我直接按通用问题处理，还是指定要结合的工作区文件？'
    const fake = {
      complete: async (messages: ModelMessage[]) => {
        calls += 1
        if (calls === 1) {
          system = String(messages[0]?.content || '')
          return { content: '', toolCalls: [{ id: 'search', name: 'search_files', arguments: { query: '行业趋势' } }] }
        }
        if (calls === 2) return { content: question, toolCalls: [] }
        return { content: '已按通用问题直接回答', toolCalls: [] }
      },
    } as unknown as ModelClient
    const events: RunEvent[] = []
    const orchestrator = new AgentOrchestrator(store, new McpManager(), () => fake, (event) => events.push(event))
    orchestrator.start('session', '分析一下今年的行业趋势')
    await waitForDone(events)
    expect(system).toContain('无上传附件时的工作区确认')
    expect(system).toContain('暂停执行')
    expect(store.getSession('session').messages.at(-1)?.content).toBe(question)
    expect(store.getSession('session').status).toBe('completed')
    orchestrator.start('session', '直接按通用问题回答')
    await waitForDone(events, 2)
    expect(calls).toBe(3)
    expect(store.getSession('session').messages.at(-1)?.content).toBe('已按通用问题直接回答')
  })
  it('retries an empty chat response before delivering the final answer', async () => {
    const store = new Store(root)
    const now = Date.now()
    store.createSession({ id: 'session', title: '空回复', mode: 'chat', workspace: store.defaultWorkspace, createdAt: now, updatedAt: now, messages: [], status: 'idle' })
    let calls = 0
    const fake = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '   ', toolCalls: [] }
        return { content: '重试后的有效回答', toolCalls: [] }
      },
    } as unknown as ModelClient
    const events: RunEvent[] = []
    const orchestrator = new AgentOrchestrator(store, new McpManager(), () => fake, (event) => events.push(event))
    orchestrator.start('session', '你好')
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('execution timeout')), 5000)
      const check = () => {
        if (events.some((event) => event.type === 'done')) { clearTimeout(timeout); resolve() }
        else setTimeout(check, 10)
      }
      check()
    })
    expect(store.getSession('session').status).toBe('completed')
    expect(calls).toBe(2)
    expect(store.getSession('session').messages.at(-1)?.content).toBe('重试后的有效回答')
  })
  it('persists the combined settled usage from an empty-result retry', async () => {
    const store = new Store(root)
    const now = Date.now()
    store.createSession({ id: 'session', title: '消耗汇总', mode: 'chat', workspace: store.defaultWorkspace, createdAt: now, updatedAt: now, messages: [], status: 'idle' })
    let calls = 0
    const events: RunEvent[] = []
    const orchestrator = new AgentOrchestrator(store, new McpManager(), (onUsage) => ({
      complete: async () => {
        calls += 1
        onUsage?.({ promptTokens: 100, completionTokens: 20, totalTokens: 120, creditCost: calls === 1 ? 2 : 3, quotedCreditCost: calls === 1 ? 2 : 3, usageSource: 'reported' })
        return { content: calls === 1 ? '' : '有效回答', toolCalls: [] }
      },
    }) as unknown as ModelClient, (event) => events.push(event))
    orchestrator.start('session', '你好')
    await waitForDone(events)
    expect(store.getSession('session').messages.at(-1)?.usage).toMatchObject({ requestCount: 2, meteredRequestCount: 2, creditCost: 5, quotedCreditCost: 5, totalTokens: 240 })
  })
  it('preserves intermediate files after failure and cleans them after a later successful run', async () => {
    const store = new Store(root)
    const now = Date.now()
    store.createSession({ id: 'session', title: '失败清理', mode: 'agent', workspace: store.defaultWorkspace, createdAt: now, updatedAt: now, messages: [], status: 'idle' })
    const tempFile = path.join(store.defaultWorkspace, dailyFolderName(), 'scratch.tmp')
    let calls = 0
    const fake = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'write-temp', name: 'write_file', arguments: { path: 'scratch.tmp', content: 'temp', purpose: 'intermediate' } }] }
        if (calls === 2) throw new Error('模型多次返回空结果，请稍后重试')
        return { content: '后续任务已完成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const events: RunEvent[] = []
    const orchestrator = new AgentOrchestrator(store, new McpManager(), () => fake, (event) => events.push(event))
    orchestrator.start('session', '执行任务')
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('execution timeout')), 5000)
      const check = () => {
        if (events.some((event) => event.type === 'done')) { clearTimeout(timeout); resolve() }
        else setTimeout(check, 10)
      }
      check()
    })
    expect(store.getSession('session').status).toBe('failed')
    expect(fs.existsSync(tempFile)).toBe(true)
    orchestrator.start('session', '继续完成任务')
    await waitForDone(events, 2)
    expect(store.getSession('session').status).toBe('completed')
    expect(fs.existsSync(tempFile)).toBe(false)
  })
  it('publishes a running progress node before the first model response', async () => {
    const store = new Store(root)
    const now = Date.now()
    store.createSession({ id: 'session', title: '实时进展', mode: 'agent', workspace: store.defaultWorkspace, createdAt: now, updatedAt: now, messages: [], status: 'idle' })
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const fake = {
      complete: async () => {
        await gate
        return { content: '已完成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const events: RunEvent[] = []
    const orchestrator = new AgentOrchestrator(store, new McpManager(), () => fake, (event) => events.push(event))
    orchestrator.start('session', '执行任务')
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('progress event timeout')), 1000)
      const check = () => {
        if (events.some((event) => event.type === 'activity')) { clearTimeout(timeout); resolve() }
        else setTimeout(check, 5)
      }
      check()
    })
    const progress = events.find((event) => event.type === 'activity')
    release()
    expect(progress).toMatchObject({ type: 'activity', activity: { label: '正在理解任务并选择技能', status: 'running' } })
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('execution timeout')), 5000)
      const check = () => {
        if (events.some((event) => event.type === 'done')) { clearTimeout(timeout); resolve() }
        else setTimeout(check, 10)
      }
      check()
    })
  })
  it('regenerates the original question without duplicating its user message', async () => {
    const store = new Store(root)
    const now = Date.now()
    store.createSession({ id: 'session', title: '重新生成', mode: 'agent', workspace: store.defaultWorkspace, createdAt: now, updatedAt: now, messages: [], status: 'idle' })
    let calls = 0
    const fake = {
      complete: async () => {
        calls += 1
        return { content: `回答 ${calls}`, toolCalls: [] }
      },
    } as unknown as ModelClient
    const events: RunEvent[] = []
    const orchestrator = new AgentOrchestrator(store, new McpManager(), () => fake, (event) => events.push(event))
    orchestrator.start('session', '回答这个问题')
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('execution timeout')), 5000)
      const check = () => {
        if (events.some((event) => event.type === 'done')) { clearTimeout(timeout); resolve() }
        else setTimeout(check, 10)
      }
      check()
    })
    const user = store.getSession('session').messages.find((message) => message.role === 'user')!
    const restarted = orchestrator.regenerate('session', user.id)
    expect(restarted.messages.map((message) => message.role)).toEqual(['user'])
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('regeneration timeout')), 5000)
      const check = () => {
        if (events.filter((event) => event.type === 'done').length >= 2) { clearTimeout(timeout); resolve() }
        else setTimeout(check, 10)
      }
      check()
    })
    expect(calls).toBe(2)
    expect(store.getSession('session').messages.map((message) => message.role)).toEqual(['user', 'assistant'])
    expect(store.getSession('session').messages.at(-1)?.content).toBe('回答 2')
  })
})

describe('attachment context and image understanding', () => {
  it('uses only uploaded files by default and carries them into follow-up questions', async () => {
    const store = new Store(root)
    const now = Date.now()
    store.createSession({ id: 'session', title: '附件分析', mode: 'agent', workspace: store.defaultWorkspace, createdAt: now, updatedAt: now, messages: [], status: 'idle' })
    const uploads = path.join(store.defaultWorkspace, 'uploads')
    fs.mkdirSync(uploads)
    const upload = path.join(uploads, 'input.txt')
    const other = path.join(store.defaultWorkspace, 'other.txt')
    fs.writeFileSync(upload, '附件中的独有事实')
    fs.writeFileSync(other, '不应默认读取的工作区内容')
    const attachment = { id: 'upload', name: 'input.txt', path: upload, size: 20, extension: '.txt', createdAt: now }
    let calls = 0
    let firstPrompt = ''
    let followUpPrompt = ''
    let toolResult = ''
    let available: string[] = []
    const fake = {
      complete: async (messages: ModelMessage[], tools: Array<{ name: string }>) => {
        calls += 1
        if (calls === 1) {
          firstPrompt = String(messages.findLast((message) => message.role === 'user')?.content || '')
          return { content: '', toolCalls: [{ id: 'read-other', name: 'read_file', arguments: { path: other } }] }
        }
        if (calls === 2) {
          toolResult = String(messages.at(-1)?.content || '')
          available = tools.map((tool) => tool.name)
        }
        if (calls === 3) followUpPrompt = String(messages.findLast((message) => message.role === 'user')?.content || '')
        return { content: '已完成附件分析', toolCalls: [] }
      },
    } as unknown as ModelClient
    const events: RunEvent[] = []
    const orchestrator = new AgentOrchestrator(store, new McpManager(), () => fake, (event) => events.push(event))
    orchestrator.start('session', '分析附件', undefined, [attachment])
    await waitForDone(events)
    expect(firstPrompt).toContain('附件中的独有事实')
    expect(firstPrompt).toContain('默认只依据')
    expect(toolResult).toContain('默认仅读取用户上传')
    expect(toolResult).not.toContain('不应默认读取的工作区内容')
    expect(available).not.toContain('list_files')
    expect(available).not.toContain('search_files')
    orchestrator.start('session', '继续根据刚才的附件回答')
    await waitForDone(events, 2)
    expect(followUpPrompt).toContain('附件中的独有事实')
    expect(store.getSession('session').status).toBe('completed')
  })

  it('allows uploaded files and workspace files together when explicitly requested', async () => {
    const store = new Store(root)
    const now = Date.now()
    store.createSession({ id: 'session', title: '联合分析', mode: 'agent', workspace: store.defaultWorkspace, createdAt: now, updatedAt: now, messages: [], status: 'idle' })
    const uploads = path.join(store.defaultWorkspace, 'uploads')
    fs.mkdirSync(uploads)
    const upload = path.join(uploads, 'input.txt')
    const other = path.join(store.defaultWorkspace, 'other.txt')
    fs.writeFileSync(upload, '附件事实')
    fs.writeFileSync(other, '工作区补充事实')
    const attachment = { id: 'upload', name: 'input.txt', path: upload, size: 20, extension: '.txt', createdAt: now }
    let calls = 0
    let prompt = ''
    let toolResult = ''
    const fake = {
      complete: async (messages: ModelMessage[]) => {
        calls += 1
        if (calls === 1) {
          prompt = String(messages.findLast((message) => message.role === 'user')?.content || '')
          return { content: '', toolCalls: [{ id: 'read-other', name: 'read_file', arguments: { path: other } }] }
        }
        toolResult = String(messages.at(-1)?.content || '')
        return { content: '联合分析完成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const events: RunEvent[] = []
    const orchestrator = new AgentOrchestrator(store, new McpManager(), () => fake, (event) => events.push(event))
    orchestrator.start('session', '请结合工作区文件和上传附件一起分析', undefined, [attachment])
    await waitForDone(events)
    expect(prompt).toContain('用户已明确要求')
    expect(toolResult).toContain('工作区补充事实')
  })

  it('denies a renamed sensitive attachment before preprocessing or model calls', async () => {
    const store = new Store(root)
    const now = Date.now()
    store.createSession({ id: 'session', title: '敏感附件', mode: 'agent', workspace: store.defaultWorkspace, createdAt: now, updatedAt: now, messages: [], status: 'idle' })
    const uploads = path.join(store.defaultWorkspace, 'uploads')
    fs.mkdirSync(uploads)
    const renamed = path.join(uploads, 'renamed.txt')
    fs.writeFileSync(renamed, 'DO_NOT_LEAK=secret')
    const attachment = { id: 'secret', name: '.env', path: renamed, size: 20, extension: '.txt', createdAt: now }
    let modelCalls = 0
    const fake = { complete: async () => { modelCalls += 1; return { content: '不应执行', toolCalls: [] } } } as unknown as ModelClient
    const events: RunEvent[] = []
    const orchestrator = new AgentOrchestrator(store, new McpManager(), () => fake, (event) => events.push(event))
    orchestrator.start('session', '分析附件', undefined, [attachment])
    await waitForDone(events)
    expect(modelCalls).toBe(0)
    expect(store.getSession('session').status).toBe('failed')
    expect(store.getSession('session').messages.at(-1)?.content).toContain('敏感资源')
  })

  it('falls back from OCR to vision and injects the parsed image content', async () => {
    const store = new Store(root)
    const now = Date.now()
    store.createSession({ id: 'session', title: '图片分析', mode: 'agent', workspace: store.defaultWorkspace, createdAt: now, updatedAt: now, messages: [], status: 'idle' })
    const uploads = path.join(store.defaultWorkspace, 'uploads')
    fs.mkdirSync(uploads)
    const image = path.join(uploads, 'blank.png')
    fs.writeFileSync(image, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'))
    const attachment = { id: 'image', name: 'blank.png', path: image, size: fs.statSync(image).size, extension: '.png', createdAt: now }
    let prompt = ''
    let visionCalls = 0
    const fake = {
      describeImage: async () => { visionCalls += 1; return '图片显示纯蓝色背景，没有可辨认文字' },
      complete: async (messages: ModelMessage[]) => {
        prompt = String(messages.findLast((message) => message.role === 'user')?.content || '')
        return { content: '图片解析完成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const events: RunEvent[] = []
    const orchestrator = new AgentOrchestrator(store, new McpManager(), () => fake, (event) => events.push(event))
    orchestrator.start('session', '描述这张图片', undefined, [attachment])
    await waitForDone(events)
    expect(visionCalls).toBe(1)
    expect(prompt).toContain('图片显示纯蓝色背景')
    expect(prompt).toContain('视觉模型解析')
    expect(store.getSession('session').status).toBe('completed')
  })
})

describe('team planning', () => {
  it('parses fenced JSON and assigns enabled specialists', () => {
    const result = parseTeamPlan('```json\n{"subtasks":[{"title":"调研","description":"收集资料","agent":"researcher"},{"title":"成文","description":"生成报告","agent":"writer"}]}\n```', ['coordinator', 'researcher', 'writer'])
    expect(result.map((task) => task.agentId)).toEqual(['researcher', 'writer'])
  })
  it('rejects invalid plans', () => {
    expect(() => parseTeamPlan('no json', ['researcher'])).toThrow('任务拆解')
    expect(() => parseTeamPlan('{"subtasks":[]}', ['researcher'])).toThrow('2 至 4')
  })
  it('returns a clarification before creating subtasks when workspace relevance is unclear', async () => {
    const store = new Store(root)
    const now = Date.now()
    store.createSession({ id: 'session', title: '团队确认', mode: 'team', workspace: store.defaultWorkspace, createdAt: now, updatedAt: now, messages: [], status: 'idle' })
    let calls = 0
    let plannerPrompt = ''
    const question = '这个问题与工作区资料的关系不明确，请确认是否直接按通用问题处理。'
    const fake = {
      complete: async (messages: ModelMessage[]) => {
        calls += 1
        plannerPrompt = String(messages[0]?.content || '')
        return { content: JSON.stringify({ clarification: question }), toolCalls: [] }
      },
    } as unknown as ModelClient
    const events: RunEvent[] = []
    const orchestrator = new AgentOrchestrator(store, new McpManager(), () => fake, (event) => events.push(event))
    orchestrator.start('session', '分析一个通用问题')
    await waitForDone(events)
    expect(calls).toBe(1)
    expect(plannerPrompt).toContain('无上传附件时的工作区确认')
    expect(plannerPrompt).toContain('clarification')
    expect(store.getSession('session').subtasks || []).toHaveLength(0)
    expect(store.getSession('session').messages.at(-1)?.content).toBe(question)
    expect(store.getSession('session').status).toBe('completed')
  })
})

describe('parallel execution', () => {
  it('runs specialists concurrently and synthesizes their results', async () => {
    const store = new Store(root)
    const now = Date.now()
    store.createSession({ id: 'session', title: '新任务', mode: 'team', workspace: store.defaultWorkspace, createdAt: now, updatedAt: now, messages: [], status: 'idle' })
    let active = 0
    let maximumActive = 0
    const modelFactory = (onUsage?: ModelUsageHandler) => ({
      complete: async (messages: ModelMessage[]) => {
        onUsage?.({ promptTokens: 10, completionTokens: 5, totalTokens: 15, creditCost: 1, quotedCreditCost: 1, usageSource: 'reported' })
        const system = messages[0]?.content || ''
        if (system.includes('把复杂目标拆')) return { content: '{"subtasks":[{"title":"资料研究","description":"研究工作区资料","agent":"researcher"},{"title":"数据分析","description":"分析关键数据","agent":"analyst"},{"title":"文档撰写","description":"撰写交付报告","agent":"writer"}]}', toolCalls: [] }
        if (system.includes('对照用户原始目标')) return { content: '团队任务已完成', toolCalls: [] }
        active += 1
        maximumActive = Math.max(maximumActive, active)
        await new Promise((resolve) => setTimeout(resolve, 40))
        active -= 1
        return { content: `完成：${messages[1]?.content}`, toolCalls: [] }
      },
    }) as unknown as ModelClient
    const events: RunEvent[] = []
    const orchestrator = new AgentOrchestrator(store, new McpManager(), modelFactory, (event) => events.push(event))
    orchestrator.start('session', '完成经营分析报告')
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('execution timeout')), 5000)
      const check = () => {
        if (events.some((event) => event.type === 'done')) { clearTimeout(timeout); resolve() }
        else setTimeout(check, 10)
      }
      check()
    })
    expect(maximumActive).toBeGreaterThan(1)
    expect(store.getSession('session').messages.filter((message) => message.role === 'agent')).toHaveLength(3)
    expect(store.getSession('session').messages.at(-1)?.content).toBe('团队任务已完成')
    expect(store.getSession('session').messages.at(-1)?.usage).toMatchObject({ requestCount: 5, meteredRequestCount: 5, creditCost: 5, totalTokens: 75 })
    expect(store.getSession('session').messages.filter((message) => message.role === 'agent').every((message) => message.usage === undefined)).toBe(true)
    expect(store.getSession('session').status).toBe('completed')
    expect(store.getSession('session').activityLog?.length).toBeGreaterThan(0)
    expect(store.getSession('session').subtasks).toHaveLength(3)
    expect(store.getSession('session').activityLog?.every((activity) => activity.status !== 'running')).toBe(true)
    expect(store.getSession('session').subtasks?.every((task) => task.status === 'completed')).toBe(true)
  })
})
