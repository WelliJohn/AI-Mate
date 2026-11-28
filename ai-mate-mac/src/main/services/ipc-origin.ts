/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

/**
 * IPC 来源校验：渲染层是不可信输入源。所有 ipcMain 通道在处理前都要确认
 * 事件确实来自本应用的主框架页面，而不是内嵌 iframe、devtools 或被诱导加载的远程页面。
 *
 * 这里只依赖事件的结构化形状（可注入纯对象测试），不直接 import electron。
 */

export interface IpcFrameLike {
  url?: string
  top?: IpcFrameLike | null
  processId?: number
  frameRoutingId?: number
}

export interface IpcSenderLike {
  getURL?: () => string
  getWebPreferences?: () => { isBackgroundPage?: boolean; nodeIntegration?: boolean } | undefined
}

export interface IpcEventLike {
  sender?: IpcSenderLike | null
  senderFrame?: IpcFrameLike | null
  senderId?: number
  processId?: number
}

export interface IpcOriginOptions {
  /** 允许的页面地址前缀；默认本应用自身的加载方式。 */
  allowedUrlPrefixes?: string[]
  /** 是否允许 file://（打包版加载本地 index.html）。默认 true。 */
  allowFileUrls?: boolean
  /** 是否只接受主框架（拒绝 iframe / devtools 子框架）。默认 true。 */
  requireMainFrame?: boolean
}

/** 默认可信来源：打包版 file:// 与开发版本机 dev server。 */
export const DEFAULT_ALLOWED_IPC_URL_PREFIXES = ['http://localhost', 'http://127.0.0.1', 'http://[::1]']

export function ipcEventUrl(event: IpcEventLike | undefined | null): string {
  if (!event) return ''
  try {
    const frameUrl = event.senderFrame?.url
    if (typeof frameUrl === 'string' && frameUrl) return frameUrl
    const senderUrl = event.sender?.getURL?.()
    if (typeof senderUrl === 'string' && senderUrl) return senderUrl
  } catch {
    return ''
  }
  return ''
}

export interface IpcOriginVerdict {
  ok: boolean
  reason?: string
  url?: string
}

/** 判定事件来源是否可信；返回结构化结论，便于记录与测试断言。 */
export function checkIpcOrigin(event: IpcEventLike | undefined | null, options: IpcOriginOptions = {}): IpcOriginVerdict {
  if (!event || typeof event !== 'object') return { ok: false, reason: '事件对象缺失' }
  const allowFile = options.allowFileUrls !== false
  const requireMainFrame = options.requireMainFrame !== false
  const prefixes = [...(options.allowedUrlPrefixes || []), ...(allowFile ? ['file://'] : []), ...DEFAULT_ALLOWED_IPC_URL_PREFIXES]

  // 1) 必须能确定发送框架；完全没有 senderFrame/sender 的事件不接受。
  const frame = event.senderFrame
  const hasSender = Boolean(event.sender)
  if (!frame && !hasSender) return { ok: false, reason: '缺少发送方框架信息' }

  // 2) 主框架校验：子框架（iframe、devtools 面板等）一律拒绝。
  if (requireMainFrame && frame && frame.top && frame.top !== frame) {
    return { ok: false, reason: '拒绝来自子框架的 IPC 事件' }
  }

  // 3) 页面地址校验：必须落在本应用允许的来源前缀内。
  const url = ipcEventUrl(event)
  if (!url) return { ok: false, reason: '无法读取发送方页面地址' }
  if (url.startsWith('about:') || url.startsWith('data:') || url.startsWith('javascript:')) {
    return { ok: false, reason: `拒绝来自 ${url.split(':')[0]} 文档的 IPC 事件`, url }
  }
  if (url.startsWith('devtools://') || url.startsWith('chrome-extension://') || url.startsWith('chrome://')) {
    return { ok: false, reason: `拒绝来自浏览器内部页面的 IPC 事件`, url }
  }
  const allowed = prefixes.some((prefix) => prefix && url.startsWith(prefix))
  if (!allowed) return { ok: false, reason: `来源地址不在允许列表内：${url}`, url }
  return { ok: true, url }
}

/** 不可信事件直接抛错；所有 ipcMain 监听器入口统一调用。 */
export function assertIpcOrigin(event: IpcEventLike | undefined | null, channel: string, options: IpcOriginOptions = {}): void {
  const verdict = checkIpcOrigin(event, options)
  if (!verdict.ok) throw new Error(`已拒绝来自不受信来源的 IPC 请求（${channel}）：${verdict.reason}`)
}

/** 主进程推送通道（webContents.send → preload 订阅），与 preload 白名单保持一致。 */
export const PUSH_CHANNELS = [
  'permission:request',
  'credential:event',
  'agent:event',
  'schedule:focus',
  'app:update-state',
  'menu:new-task',
  'menu:about',
] as const

export type PushChannel = (typeof PUSH_CHANNELS)[number]

/**
 * 推送通道订阅校验（纯逻辑版）：preload 处于 sandbox 无法 require 相对模块，
 * 因此同样的校验内联在 preload.ts，本函数用于单测与两侧一致性检查。
 */
export function checkPushSubscription(channel: unknown, callback: unknown): IpcOriginVerdict {
  if (typeof channel !== 'string' || !(PUSH_CHANNELS as readonly string[]).includes(channel)) {
    return { ok: false, reason: `未知的推送通道：${String(channel)}` }
  }
  if (typeof callback !== 'function') return { ok: false, reason: '订阅回调必须是函数' }
  return { ok: true, url: channel }
}
