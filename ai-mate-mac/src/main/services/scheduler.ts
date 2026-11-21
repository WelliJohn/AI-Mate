/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { Attachment, ScheduledTask } from '../../shared/types'
import type { Store } from './store'
import { notificationChannelNames } from './notifications'

export interface ScheduledRunResult {
  text: string
  attachments: Attachment[]
}

interface SchedulerDeps {
  store: Store
  runTask: (task: ScheduledTask) => Promise<ScheduledRunResult>
  sendResult: (task: ScheduledTask, result: ScheduledRunResult) => Promise<void>
  /** 任务执行失败或结果推送失败时的系统通知回调（可选，未注入则只写 lastSummary）。 */
  onFailure?: (task: ScheduledTask, reason: string, stage: 'run' | 'delivery') => void
  now?: () => Date
  tickMs?: number
}

function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

export function shouldRunTask(task: ScheduledTask, now: Date): boolean {
  if (!task.enabled) return false
  const match = /^(\d{1,2}):(\d{2})$/.exec(task.timeHHmm.trim())
  if (!match) return false
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours > 23 || minutes > 59) return false
  const scheduled = new Date(now)
  scheduled.setHours(hours, minutes, 0, 0)
  if (now.getTime() < scheduled.getTime()) return false
  if (task.lastRunAt && isSameDay(new Date(task.lastRunAt), now)) return false
  return true
}

export class TaskScheduler {
  private timer?: NodeJS.Timeout
  private running = new Set<string>()
  private readonly now: () => Date
  private readonly tickMs: number

  constructor(private deps: SchedulerDeps) {
    this.now = deps.now || (() => new Date())
    this.tickMs = deps.tickMs || 30000
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => { void this.tick() }, this.tickMs)
    void this.tick()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
  }

  async tick(): Promise<void> {
    const now = this.now()
    for (const task of this.deps.store.getSchedules()) {
      if (this.running.has(task.id)) continue
      if (!shouldRunTask(task, now)) continue
      void this.execute(task)
    }
  }

  async execute(task: ScheduledTask): Promise<void> {
    if (this.running.has(task.id)) return
    this.running.add(task.id)
    try {
      const result = await this.deps.runTask(task)
      let notificationNote = ''
      const channelName = notificationChannelNames[task.notificationChannel || 'email']
      try {
        await this.deps.sendResult(task, result)
        notificationNote = `结果已推送到${channelName}`
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        notificationNote = `${channelName === '邮箱' ? '邮件' : channelName}推送失败：${reason}`
        this.deps.onFailure?.(task, reason, 'delivery')
      }
      const summary = `${result.text.slice(0, 180)}${notificationNote ? `（${notificationNote}）` : ''}`
      this.deps.store.updateScheduleRun(task.id, { lastRunAt: Date.now(), lastStatus: 'completed', lastSummary: summary })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      this.deps.store.updateScheduleRun(task.id, { lastRunAt: Date.now(), lastStatus: 'failed', lastSummary: reason })
      this.deps.onFailure?.(task, reason, 'run')
    } finally {
      this.running.delete(task.id)
    }
  }
}
