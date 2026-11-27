/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { checkIpcOrigin, type IpcEventLike, type IpcOriginOptions } from './ipc-origin'

/**
 * IPC 守卫：对 ipcMain 做猴补丁包装 handle/on，让所有通道（含未来新增的通道）
 * 在执行前统一经过来源校验，避免"新增通道忘记校验"这类漏检。
 *
 * 不直接 import electron：测试传入 fake ipcMain 即可覆盖全部分支。
 */

export interface IpcGuardListener {
  (event: unknown, ...args: unknown[]): unknown
}

export interface IpcMainLike {
  handle(channel: string, listener: IpcGuardListener): unknown
  on(channel: string, listener: IpcGuardListener): unknown
}

export interface IpcGuardOptions extends IpcOriginOptions {
  /** 每次拒绝时回调（写日志 / 计数），不得抛出。 */
  onViolation?: (info: { channel: string; kind: 'handle' | 'on'; reason: string }) => void
}

export interface IpcGuardStats {
  /** 已注册（被守卫包裹）的唯一通道数。 */
  channels: number
  /** 注册点数量：handle + on 的调用次数。 */
  registrations: number
  /** 通过来源校验并真正执行的事件数。 */
  allowed: number
  /** 被来源校验拦下的事件数。 */
  rejected: number
}

export interface IpcGuard {
  stats(): IpcGuardStats
  /** 已注册通道（排序后），用于与 preload 白名单交叉核对。 */
  channels(): string[]
  uninstall(): void
}

const GUARDED = Symbol.for('ai-mate.ipc-guard')

interface GuardedIpcMain {
  [GUARDED]?: IpcGuard
  handle?: unknown
  on?: unknown
}

/**
 * 安装 IPC 来源守卫。必须在注册任何 ipcMain 通道之前调用。
 * 幂等：重复安装返回同一实例。
 */
export function installIpcGuard(ipcMain: IpcMainLike, options: IpcGuardOptions = {}): IpcGuard {
  const target = ipcMain as IpcMainLike & GuardedIpcMain
  const existing = target[GUARDED]
  if (existing) return existing

  const registry = new Map<string, { kind: 'handle' | 'on'; count: number }>()
  const originalHandle = ipcMain.handle.bind(ipcMain)
  const originalOn = ipcMain.on.bind(ipcMain)
  const stats = { allowed: 0, rejected: 0 }
  const registrations = { count: 0 }

  const wrap = (kind: 'handle' | 'on', listener: IpcGuardListener, channel: string): IpcGuardListener => {
    if (typeof listener !== 'function') throw new Error(`IPC 通道 ${channel} 的监听器必须是函数`)
    const guarded: IpcGuardListener = function (this: unknown, event: unknown, ...args: unknown[]) {
      const verdict = checkIpcOrigin(event as IpcEventLike, options)
      if (!verdict.ok) {
        stats.rejected += 1
        const reason = verdict.reason || '来源不可信'
        try {
          options.onViolation?.({ channel, kind, reason })
        } catch { /* 日志回调不得影响拒绝流程 */ }
        throw new Error(`已拒绝来自不受信来源的 IPC 请求（${channel}）：${reason}`)
      }
      stats.allowed += 1
      return listener.call(this, event, ...args)
    }
    // 标记原监听器，便于调试与卸载还原。
    Object.defineProperty(guarded, 'name', { value: listener.name || `${kind}:${channel}` })
    return guarded
  }

  const record = (kind: 'handle' | 'on', channel: string): void => {
    if (typeof channel !== 'string' || !channel) throw new Error('IPC 通道名必须是非空字符串')
    registrations.count += 1
    const entry = registry.get(channel)
    if (entry) entry.count += 1
    else registry.set(channel, { kind, count: 1 })
  }

  target.handle = (channel: string, listener: IpcGuardListener): unknown => {
    record('handle', channel)
    return originalHandle(channel, wrap('handle', listener, channel))
  }
  target.on = (channel: string, listener: IpcGuardListener): unknown => {
    record('on', channel)
    return originalOn(channel, wrap('on', listener, channel))
  }

  const guard: IpcGuard = {
    stats: () => ({ channels: registry.size, registrations: registrations.count, allowed: stats.allowed, rejected: stats.rejected }),
    channels: () => [...registry.keys()].sort(),
    uninstall: () => {
      target.handle = originalHandle
      target.on = originalOn
      delete target[GUARDED]
    },
  }
  target[GUARDED] = guard
  return guard
}
