/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { checkIpcOrigin, checkPushSubscription, assertIpcOrigin, PUSH_CHANNELS } from '../src/main/services/ipc-origin'
import { installIpcGuard, type IpcMainLike } from '../src/main/services/ipc-guard'

function frame(url: string, top?: unknown): Record<string, unknown> {
  const value: Record<string, unknown> = { url }
  if (top !== undefined) value.top = top
  return value
}

function trusted(url = 'file:///Applications/A%20Mate.app/index.html'): Record<string, unknown> {
  const value: Record<string, unknown> = { sender: { getURL: () => url } }
  value.senderFrame = frame(url)
  ;(value.senderFrame as Record<string, unknown>).top = value.senderFrame
  return value
}

function fakeIpcMain(): IpcMainLike & { handlers: Map<string, (event: unknown, ...args: unknown[]) => unknown> } {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  return {
    handlers,
    handle: (channel, listener) => { handlers.set(channel, listener) },
    on: (channel, listener) => { handlers.set(`on:${channel}`, listener); return undefined },
  }
}

describe('ipc origin checks', () => {
  it('accepts the packaged file:// main frame', () => {
    expect(checkIpcOrigin(trusted()).ok).toBe(true)
  })
  it('accepts the localhost dev server', () => {
    expect(checkIpcOrigin(trusted('http://localhost:5173/')).ok).toBe(true)
    expect(checkIpcOrigin(trusted('http://127.0.0.1:5173/')).ok).toBe(true)
  })
  it('rejects a missing event', () => {
    expect(checkIpcOrigin(undefined).ok).toBe(false)
    expect(checkIpcOrigin(null).ok).toBe(false)
  })
  it('rejects events with no sender information', () => {
    expect(checkIpcOrigin({})).toMatchObject({ ok: false, reason: expect.stringContaining('缺少发送方框架信息') })
  })
  it('rejects about:blank and data: documents', () => {
    expect(checkIpcOrigin(trusted('about:blank')).ok).toBe(false)
    expect(checkIpcOrigin(trusted('data:text/html,<b>x</b>')).ok).toBe(false)
    expect(checkIpcOrigin(trusted('javascript:alert(1)')).ok).toBe(false)
  })
  it('rejects devtools and extension origins', () => {
    expect(checkIpcOrigin(trusted('devtools://devtools/bundled/inspector.html')).ok).toBe(false)
    expect(checkIpcOrigin(trusted('chrome-extension://abcdef/page.html')).ok).toBe(false)
  })
  it('rejects arbitrary remote origins', () => {
    const verdict = checkIpcOrigin(trusted('https://evil.example.com/phish.html'))
    expect(verdict.ok).toBe(false)
    expect(verdict.reason).toContain('不在允许列表内')
    expect(verdict.url).toContain('evil.example.com')
  })
  it('rejects subframes while allowing the top frame itself', () => {
    const topLevel = frame('file:///app/index.html')
    topLevel.top = topLevel
    expect(checkIpcOrigin({ senderFrame: topLevel }).ok).toBe(true)

    const main = frame('file:///app/index.html')
    const sub = frame('https://evil.example.com/frame.html')
    sub.top = main
    expect(checkIpcOrigin({ senderFrame: sub }).ok).toBe(false)
  })
  it('tolerates frames without a top reference', () => {
    expect(checkIpcOrigin({ senderFrame: frame('file:///app/index.html') }).ok).toBe(true)
  })
  it('can disable file:// or add extra allowed prefixes', () => {
    expect(checkIpcOrigin(trusted(), { allowFileUrls: false }).ok).toBe(false)
    expect(checkIpcOrigin(trusted('https://ci.example.dev/'), { allowedUrlPrefixes: ['https://ci.example.dev/'] }).ok).toBe(true)
  })
  it('falls back to the sender url when the frame url is missing', () => {
    const event = { sender: { getURL: () => 'file:///app/index.html' }, senderFrame: {} }
    expect(checkIpcOrigin(event).ok).toBe(true)
  })
  it('throws a channel-scoped error through assertIpcOrigin', () => {
    expect(() => assertIpcOrigin({}, 'agent:send')).toThrow('agent:send')
    expect(() => assertIpcOrigin(trusted(), 'agent:send')).not.toThrow()
  })
  it('validates push channel subscriptions', () => {
    expect(checkPushSubscription('agent:event', () => undefined).ok).toBe(true)
    expect(checkPushSubscription('agent:event', null).ok).toBe(false)
    expect(checkPushSubscription('evil:channel', () => undefined)).toMatchObject({ ok: false, reason: expect.stringContaining('未知的推送通道') })
    expect(checkPushSubscription(123, () => undefined).ok).toBe(false)
  })
})

describe('ipc guard installation', () => {
  it('wraps registered handle channels with origin validation', () => {
    const ipc = fakeIpcMain()
    installIpcGuard(ipc)
    const handler = vi.fn(() => 'done')
    ipc.handle('app:bootstrap', handler)
    expect(ipc.handlers.get('app:bootstrap')).not.toBe(handler)
    expect(ipc.handlers.get('app:bootstrap')!(trusted())).toBe('done')
    expect(handler).toHaveBeenCalledOnce()
  })
  it('rejects untrusted events before the handler runs', () => {
    const ipc = fakeIpcMain()
    installIpcGuard(ipc)
    const handler = vi.fn()
    ipc.handle('agent:send', handler)
    expect(() => ipc.handlers.get('agent:send')!(trusted('https://evil.example.com/x.html'))).toThrow('已拒绝来自不受信来源的 IPC 请求（agent:send）')
    expect(handler).not.toHaveBeenCalled()
  })
  it('rejects events with no sender at all', () => {
    const ipc = fakeIpcMain()
    installIpcGuard(ipc)
    ipc.handle('session:create', vi.fn())
    expect(() => ipc.handlers.get('session:create')!({})).toThrow('缺少发送方框架信息')
  })
  it('passes arguments through to the wrapped handler', () => {
    const ipc = fakeIpcMain()
    installIpcGuard(ipc)
    const handler = vi.fn((event: unknown, id: string) => `id:${id}`)
    ipc.handle('session:delete', handler)
    expect(ipc.handlers.get('session:delete')!(trusted(), 'abc')).toBe('id:abc')
  })
  it('reports violations to the configured callback', () => {
    const onViolation = vi.fn()
    const ipc = fakeIpcMain()
    installIpcGuard(ipc, { onViolation })
    ipc.handle('file:read', vi.fn())
    expect(() => ipc.handlers.get('file:read')!(trusted('about:blank'))).toThrow()
    expect(onViolation).toHaveBeenCalledWith({ channel: 'file:read', kind: 'handle', reason: expect.any(String) })
  })
  it('does not let a throwing violation callback break the rejection', () => {
    const ipc = fakeIpcMain()
    installIpcGuard(ipc, { onViolation: () => { throw new Error('日志失败') } })
    ipc.handle('file:read', vi.fn())
    expect(() => ipc.handlers.get('file:read')!(trusted('about:blank'))).toThrow('已拒绝来自不受信来源的 IPC 请求')
  })
  it('counts allowed and rejected events', () => {
    const ipc = fakeIpcMain()
    const guard = installIpcGuard(ipc)
    ipc.handle('a:one', vi.fn())
    ipc.handle('a:two', vi.fn())
    const handler = (channel: string) => ipc.handlers.get(channel)!
    handler('a:one')(trusted())
    handler('a:one')(trusted())
    try { handler('a:two')(trusted('https://evil.example.com/')) } catch { /* 预期拒绝 */ }
    expect(guard.stats()).toMatchObject({ allowed: 2, rejected: 1, channels: 2, registrations: 2 })
  })
  it('lists unique registered channels in sorted order', () => {
    const ipc = fakeIpcMain()
    const guard = installIpcGuard(ipc)
    ipc.handle('z:last', vi.fn())
    ipc.handle('a:first', vi.fn())
    ipc.on('m:middle', vi.fn())
    expect(guard.channels()).toEqual(['a:first', 'm:middle', 'z:last'])
  })
  it('counts repeat registrations on one channel', () => {
    const ipc = fakeIpcMain()
    const guard = installIpcGuard(ipc)
    ipc.handle('dup:channel', vi.fn())
    ipc.handle('dup:channel', vi.fn())
    expect(guard.stats()).toMatchObject({ channels: 1, registrations: 2 })
  })
  it('guards plain on() listeners too', () => {
    const ipc = fakeIpcMain()
    installIpcGuard(ipc)
    const listener = vi.fn()
    ipc.on('renderer:event', listener)
    const wrapped = ipc.handlers.get('on:renderer:event')!
    expect(() => wrapped(trusted('https://evil.example.com/'))).toThrow()
    wrapped(trusted())
    expect(listener).toHaveBeenCalledOnce()
  })
  it('rejects non-function listeners', () => {
    const ipc = fakeIpcMain()
    installIpcGuard(ipc)
    expect(() => ipc.handle('a:b', undefined as never)).toThrow('监听器必须是函数')
  })
  it('rejects empty channel names', () => {
    const ipc = fakeIpcMain()
    installIpcGuard(ipc)
    expect(() => ipc.handle('', vi.fn())).toThrow('通道名必须是非空字符串')
  })
  it('is idempotent across repeated installation', () => {
    const ipc = fakeIpcMain()
    const first = installIpcGuard(ipc)
    const second = installIpcGuard(ipc)
    expect(second).toBe(first)
  })
  it('restores unwrapped registration on uninstall', () => {
    const ipc = fakeIpcMain()
    const guard = installIpcGuard(ipc)
    ipc.handle('a:b', vi.fn())
    guard.uninstall()
    const raw = vi.fn()
    ipc.handle('c:d', raw)
    // 卸载后注册的就是原始监听器本身，不再被包裹。
    expect(ipc.handlers.get('c:d')).toBe(raw)
  })
})

describe('push channel consistency', () => {
  const preloadSource = fs.readFileSync(path.resolve(__dirname, '../src/main/preload.ts'), 'utf8')
  const mainSources = ['index.ts', 'services/ipc.ts', 'services/extensions.ts', 'updater.ts', 'services/permission-dialog.ts', 'services/credentials.ts', 'services/scheduler.ts', 'providers/provider-ipc.ts']
    .map((name) => path.resolve(__dirname, '../src/main', name))
    .filter((file) => fs.existsSync(file))
    .map((file) => fs.readFileSync(file, 'utf8'))
    .join('\n')

  it('declares the same push channel allowlist in preload', () => {
    for (const channel of PUSH_CHANNELS) expect(preloadSource).toContain(`'${channel}'`)
    const declared = [...preloadSource.matchAll(/const PUSH_CHANNELS = \[([\s\S]*?)\] as const/g)]
    expect(declared).toHaveLength(1)
    const channels = [...declared[0][1].matchAll(/'([^']+)'/g)].map((match) => match[1])
    expect(channels).toEqual([...PUSH_CHANNELS])
  })
  it('routes every preload subscription through the guarded helper', () => {
    expect(preloadSource).toContain('function subscribe<')
    expect((preloadSource.match(/ipcRenderer\.on\(/g) || []).length).toBe(1)
    expect((preloadSource.match(/>\s*subscribe</g) || []).length).toBe(PUSH_CHANNELS.length)
    expect(preloadSource).toContain('拒绝订阅未知推送通道')
    expect(preloadSource).toContain('event.sender !== ipcRenderer')
  })
  it('only pushes channels that preload is allowed to subscribe to', () => {
    const sent = [...mainSources.matchAll(/webContents\.send\('([^']+)'/g)].map((match) => match[1])
    expect(sent.length).toBeGreaterThan(0)
    for (const channel of sent) expect(PUSH_CHANNELS as readonly string[]).toContain(channel)
  })
  it('never exposes a plaintext api key through push channels', () => {
    expect(PUSH_CHANNELS).toHaveLength(5)
    expect(PUSH_CHANNELS).not.toContain('settings:save')
  })
})
