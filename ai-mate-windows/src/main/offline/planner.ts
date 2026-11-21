/**
 * 本地 Agent 调度器（无后端时的主进程内置任务引擎）。
 *
 * 现有 AgentOrchestrator 已能在 Electron 主进程内独立跑工具调用循环；本调度器解决的是
 * "没有服务端任务系统时，如何在本地排队、限流、取消与持久化任务状态"：
 * - FIFO 内存队列 + 可配置并发（默认 1，贴合单机本地资源）；
 * - 任务状态机 queued -> running -> completed/failed/cancelled；
 * - 状态快照同步落盘（offline-tasks.json，临时文件 + 原子 rename），重启后把上次未完成的
 *   running/queued 任务标记为 cancelled，避免悬挂；
 * - 通过注入的 runner 回调真正执行（生产接到 orchestrator，测试可注入假实现）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { LocalAgentTask } from './types'

export type TaskRunner = (task: LocalAgentTask, signal: AbortSignal) => Promise<void>

const TERMINAL = new Set(['completed', 'failed', 'cancelled'])

export class LocalAgentScheduler {
  /** 活动任务（queued + running），按入队顺序。 */
  private active: LocalAgentTask[] = []
  private running = new Map<string, { task: LocalAgentTask; controller: AbortController }>()
  /** 已结束任务（历史）。 */
  private history: LocalAgentTask[] = []
  private readonly storeFile: string
  private readonly dir: string
  private readonly runner: TaskRunner
  private readonly concurrency: number

  constructor(dir: string, runner: TaskRunner, concurrency = 1) {
    this.dir = dir
    this.runner = runner
    this.concurrency = concurrency
    fs.mkdirSync(dir, { recursive: true })
    this.storeFile = path.join(dir, 'offline-tasks.json')
    this.recover()
  }

  private recover(): void {
    if (!fs.existsSync(this.storeFile)) return
    try {
      const tasks = JSON.parse(fs.readFileSync(this.storeFile, 'utf8')) as LocalAgentTask[]
      for (const task of tasks) {
        if (task.status === 'running' || task.status === 'queued') {
          // 上次进程退出时仍未完成：标记取消，由用户决定是否重跑。
          this.history.push({ ...task, status: 'cancelled', finishedAt: Date.now(), error: '应用重启，本地任务被中断' })
        } else {
          this.history.push(task)
        }
      }
      this.persist()
    } catch {
      this.history = []
    }
  }

  enqueue(input: { sessionId: string; input: string }): LocalAgentTask {
    const task: LocalAgentTask = {
      id: randomUUID(),
      sessionId: input.sessionId,
      input: input.input,
      status: 'queued',
      createdAt: Date.now(),
      steps: 0,
    }
    this.active.push(task)
    this.persist()
    this.pump()
    return task
  }

  cancel(taskId: string): boolean {
    const running = this.running.get(taskId)
    if (running) {
      running.controller.abort()
      return true
    }
    const index = this.active.findIndex((t) => t.id === taskId && t.status === 'queued')
    if (index >= 0) {
      const [removed] = this.active.splice(index, 1)
      removed.status = 'cancelled'
      removed.finishedAt = Date.now()
      this.history.unshift(removed)
      this.persist()
      return true
    }
    return false
  }

  /** 活动任务（排队中 + 运行中）。 */
  list(): LocalAgentTask[] {
    return [...this.active].sort((a, b) => b.createdAt - a.createdAt)
  }

  historyList(): LocalAgentTask[] {
    return [...this.history].sort((a, b) => b.createdAt - a.createdAt)
  }

  private pump(): void {
    while (this.running.size < this.concurrency) {
      const task = this.active.find((t) => t.status === 'queued')
      if (!task) return
      task.status = 'running'
      task.startedAt = Date.now()
      const controller = new AbortController()
      this.running.set(task.id, { task, controller })
      this.persist()
      void this.runner(task, controller.signal)
        .then(() => {
          if (!controller.signal.aborted) {
            task.status = 'completed'
            task.finishedAt = Date.now()
          }
        })
        .catch((error: unknown) => {
          task.status = controller.signal.aborted ? 'cancelled' : 'failed'
          task.error = error instanceof Error ? error.message : String(error)
          task.finishedAt = Date.now()
        })
        .finally(() => {
          this.running.delete(task.id)
          this.active = this.active.filter((t) => t.id !== task.id)
          if (TERMINAL.has(task.status)) this.history.unshift(task)
          this.persist()
          this.pump()
        })
    }
  }

  /** 同步原子落盘；本地任务量级小，直接写即可，避免防抖造成的恢复竞态。 */
  private persist(): void {
    const snapshot = [...this.active, ...this.history]
    const tmp = `${this.storeFile}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(snapshot), 'utf8')
    fs.renameSync(tmp, this.storeFile)
  }

  /** 显式刷盘（当前实现为同步写，保留接口便于测试与未来切换）。 */
  flush(): void {
    this.persist()
  }
}
