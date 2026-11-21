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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Store } from '../src/main/services/store'
import { shouldRunTask, TaskScheduler } from '../src/main/services/scheduler'
import { sendScheduleEmail, testEmailConnection } from '../src/main/services/mailer'
import type { EmailSettings, ScheduledTask } from '../src/shared/types'

let root = ''
let store: Store

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-scheduler-'))
  store = new Store(path.join(root, 'app-data'))
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(root, { recursive: true, force: true })
})

function makeTask(overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  return { id: 'task-1', name: '每日推送', prompt: '整理新闻', mode: 'agent', executionMode: 'fast', skillIds: [], workspace: store.defaultWorkspace, timeHHmm: '09:00', enabled: true, recipients: [], createdAt: 0, updatedAt: 0, ...overrides }
}

const at = (hours: number, minutes: number) => new Date(2026, 10, 7, hours, minutes, 0)

describe('shouldRunTask scheduling rules', () => {
  it('runs when the scheduled time has passed and not yet run today', () => {
    expect(shouldRunTask(makeTask(), at(10, 0))).toBe(true)
  })
  it('does not run before the scheduled time', () => {
    expect(shouldRunTask(makeTask(), at(8, 0))).toBe(false)
  })
  it('does not run twice on the same day', () => {
    const task = makeTask({ lastRunAt: at(9, 30).getTime() })
    expect(shouldRunTask(task, at(11, 0))).toBe(false)
  })
  it('runs again on a later day', () => {
    const yesterday = new Date(2026, 10, 6, 9, 30).getTime()
    expect(shouldRunTask(makeTask({ lastRunAt: yesterday }), at(10, 0))).toBe(true)
  })
  it('skips disabled tasks and invalid times', () => {
    expect(shouldRunTask(makeTask({ enabled: false }), at(10, 0))).toBe(false)
    expect(shouldRunTask(makeTask({ timeHHmm: 'abc' }), at(10, 0))).toBe(false)
    expect(shouldRunTask(makeTask({ timeHHmm: '25:00' }), at(10, 0))).toBe(false)
  })
})

describe('TaskScheduler execution', () => {
  it('executes a task, sends the result and records completion', async () => {
    const task = makeTask()
    store.saveSchedule(task)
    const runTask = vi.fn().mockResolvedValue({ text: '今日结果', attachments: [] })
    const sendResult = vi.fn().mockResolvedValue(undefined)
    const scheduler = new TaskScheduler({ store, runTask, sendResult, now: () => at(10, 0) })
    await scheduler.execute(task)
    expect(runTask).toHaveBeenCalledWith(task)
    expect(sendResult).toHaveBeenCalledWith(task, { text: '今日结果', attachments: [] })
    const updated = store.getSchedules().find((item) => item.id === task.id)!
    expect(updated.lastStatus).toBe('completed')
    expect(updated.lastRunAt).toBeGreaterThan(0)
    expect(updated.lastSummary).toContain('结果已推送到邮箱')
  })
  it('records the selected notification channel in the run summary', async () => {
    const task = makeTask({ notificationChannel: 'dingtalk' })
    store.saveSchedule(task)
    const scheduler = new TaskScheduler({ store, runTask: vi.fn().mockResolvedValue({ text: '结果', attachments: [] }), sendResult: vi.fn().mockResolvedValue(undefined), now: () => at(10, 0) })
    await scheduler.execute(task)
    expect(store.getSchedules()[0].lastSummary).toContain('结果已推送到钉钉')
  })
  it('records email failures without failing the task', async () => {
    const task = makeTask()
    store.saveSchedule(task)
    const scheduler = new TaskScheduler({ store, runTask: vi.fn().mockResolvedValue({ text: '结果', attachments: [] }), sendResult: vi.fn().mockRejectedValue(new Error('SMTP 连接失败')), now: () => at(10, 0) })
    await scheduler.execute(task)
    const updated = store.getSchedules().find((item) => item.id === task.id)!
    expect(updated.lastStatus).toBe('completed')
    expect(updated.lastSummary).toContain('邮件推送失败')
  })
  it('records a failed status when the task throws', async () => {
    const task = makeTask()
    store.saveSchedule(task)
    const scheduler = new TaskScheduler({ store, runTask: vi.fn().mockRejectedValue(new Error('模型不可用')), sendResult: vi.fn(), now: () => at(10, 0) })
    await scheduler.execute(task)
    expect(store.getSchedules().find((item) => item.id === task.id)!.lastStatus).toBe('failed')
  })
  it('invokes onFailure with the run stage when task execution throws', async () => {
    const task = makeTask()
    store.saveSchedule(task)
    const onFailure = vi.fn()
    const scheduler = new TaskScheduler({ store, runTask: vi.fn().mockRejectedValue(new Error('上游中断')), sendResult: vi.fn(), onFailure, now: () => at(10, 0) })
    await scheduler.execute(task)
    expect(onFailure).toHaveBeenCalledTimes(1)
    expect(onFailure).toHaveBeenCalledWith(task, '上游中断', 'run')
  })
  it('invokes onFailure with the delivery stage while keeping the task completed when push fails', async () => {
    const task = makeTask()
    store.saveSchedule(task)
    const onFailure = vi.fn()
    const scheduler = new TaskScheduler({
      store,
      runTask: vi.fn().mockResolvedValue({ text: '结果', attachments: [] }),
      sendResult: vi.fn().mockRejectedValue(new Error('webhook 401')),
      onFailure,
      now: () => at(10, 0),
    })
    await scheduler.execute(task)
    expect(onFailure).toHaveBeenCalledTimes(1)
    expect(onFailure).toHaveBeenCalledWith(task, 'webhook 401', 'delivery')
    expect(store.getSchedules().find((item) => item.id === task.id)!.lastStatus).toBe('completed')
  })
  it('triggers due tasks on tick for catch-up execution', async () => {
    const task = makeTask({ timeHHmm: '09:00' })
    store.saveSchedule(task)
    const runTask = vi.fn().mockResolvedValue({ text: '补跑结果', attachments: [] })
    const scheduler = new TaskScheduler({ store, runTask, sendResult: vi.fn().mockResolvedValue(undefined), now: () => at(12, 0) })
    await scheduler.tick()
    await vi.waitFor(() => { expect(runTask).toHaveBeenCalled() })
  })
})

describe('schedule persistence', () => {
  it('creates, updates, toggles and deletes schedules', () => {
    const task = makeTask()
    store.saveSchedule(task)
    expect(store.getSchedules()).toHaveLength(1)
    store.saveSchedule({ ...task, name: '更新后的名称' })
    expect(store.getSchedules()).toHaveLength(1)
    expect(store.getSchedules()[0].name).toBe('更新后的名称')
    store.toggleSchedule(task.id, false)
    expect(store.getSchedules()[0].enabled).toBe(false)
    store.updateScheduleRun(task.id, { lastRunAt: 123, lastStatus: 'completed', lastSummary: 'ok' })
    expect(store.getSchedules()[0].lastRunAt).toBe(123)
    store.deleteSchedule(task.id)
    expect(store.getSchedules()).toHaveLength(0)
  })
})

describe('email configuration validation', () => {
  const baseEmail: EmailSettings = { smtpHost: 'smtp.example.com', smtpPort: 465, secure: true, user: 'a@example.com', hasPassword: true, from: '', recipients: ['b@example.com'] }
  it('rejects a missing SMTP host before connecting', async () => {
    await expect(sendScheduleEmail({ ...baseEmail, smtpHost: '' }, 'secret', { subject: 's', text: 't' })).rejects.toThrow('SMTP 服务器')
  })
  it('rejects a missing account', async () => {
    await expect(sendScheduleEmail({ ...baseEmail, user: '' }, 'secret', { subject: 's', text: 't' })).rejects.toThrow('邮箱账号')
  })
  it('rejects when no recipients are configured', async () => {
    await expect(sendScheduleEmail({ ...baseEmail, recipients: [] }, 'secret', { subject: 's', text: 't' })).rejects.toThrow('收件人邮箱')
  })
  it('reports a friendly error for invalid test configuration', async () => {
    const result = await testEmailConnection({ ...baseEmail, smtpHost: '' }, 'secret')
    expect(result.success).toBe(false)
    expect(result.message).toContain('SMTP 服务器')
  })
})
