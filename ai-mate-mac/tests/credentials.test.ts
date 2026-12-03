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
import { CredentialManager, isCredentialAuthError } from '../src/main/services/credentials'
import { Store } from '../src/main/services/store'

let root = ''
let store: Store

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-credentials-'))
  store = new Store(root)
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('credential lifecycle', () => {
  it('persists validity and expires only when the configured deadline passes', () => {
    let now = 1700000000000
    const onChange = vi.fn()
    const manager = new CredentialManager(store, onChange, () => now)
    const reference = { kind: 'model' as const, name: 'DeepSeek' }
    manager.setExpiry(reference, now + 10000)
    manager.markValid(reference)
    manager.markValid(reference)
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(manager.checkExpirations()[0]).toMatchObject({ id: 'model', status: 'valid' })
    now += 10001
    expect(manager.checkExpirations()[0]).toMatchObject({ id: 'model', status: 'expired', reason: expect.stringContaining('有效期') })
    const restarted = new CredentialManager(new Store(root), () => undefined, () => now)
    expect(restarted.list()[0].status).toBe('expired')
    restarted.stop()
  })

  it('解密失败直接标记失效，不依赖鉴权错误文案', () => {
    const manager = new CredentialManager(store, () => undefined)
    const reference = { kind: 'model' as const, name: '百炼' }
    manager.markValid(reference)
    manager.markInvalid(reference, new Error('本地模型 API Key 已失效（签名或钥匙串变化），请重新配置'))
    expect(manager.list()[0]).toMatchObject({ status: 'expired', reason: expect.stringContaining('重新配置') })
    manager.markConfigured(reference)
    expect(manager.list()[0]).toMatchObject({ status: 'unknown', reason: undefined })
  })

  it('marks explicit authentication failures and clears them after reconfiguration', () => {    const manager = new CredentialManager(store, () => undefined)
    const reference = { kind: 'mcp' as const, resourceId: 'server-one', name: '企业知识库' }
    manager.markValid(reference)
    manager.markAuthError(reference, 'HTTP 401: token=[REDACTED]')
    expect(manager.list()[0]).toMatchObject({ id: 'mcp:server-one', status: 'expired' })
    manager.markConfigured(reference)
    expect(manager.list()[0]).toMatchObject({ status: 'unknown', reason: undefined })
    manager.markValid(reference)
    expect(manager.list()[0].status).toBe('valid')
  })

  it('supports immediate expiry and removes deleted third-party state', () => {
    let now = 1700000000000
    const manager = new CredentialManager(store, () => undefined, () => now)
    const reference = { kind: 'email' as const, name: 'SMTP 邮箱' }
    manager.setExpiry(reference, now - 1)
    expect(manager.list()[0].status).toBe('expired')
    now += 1000
    manager.setExpiry(reference, now + 10000)
    expect(manager.list()[0].status).toBe('unknown')
    manager.remove(reference)
    expect(manager.list()).toEqual([])
  })

  it('distinguishes authentication failures from network and quota errors', () => {
    expect(isCredentialAuthError('model returned 401')).toBe(true)
    expect(isCredentialAuthError('HTTP 403 Forbidden')).toBe(true)
    expect(isCredentialAuthError('SMTP EAUTH 535')).toBe(true)
    expect(isCredentialAuthError('HTTP 429 quota exceeded')).toBe(false)
    expect(isCredentialAuthError('ENOTFOUND proxy.internal')).toBe(false)
  })

  it('ignores unrelated TOKEN wording and still catches qualified token auth failures', () => {
    // 仅包含 token 字样的用量/限流/参数错误不是鉴权失败，不能误伤正常凭证。
    expect(isCredentialAuthError('this model supports at most 8192 max_tokens')).toBe(false)
    expect(isCredentialAuthError('token limit exceeded, please reduce context')).toBe(false)
    expect(isCredentialAuthError('completionTokens 120 is over the cap')).toBe(false)
    // 带鉴权语义的 token 错误仍然精准命中。
    expect(isCredentialAuthError('invalid access token used for request')).toBe(true)
    expect(isCredentialAuthError('token expired or revoked')).toBe(true)
    expect(isCredentialAuthError('Invalid bearer token: bad signature')).toBe(true)
    expect(isCredentialAuthError('invalid client_secret provided')).toBe(true)
  })

  it('markAuthError leaves valid credentials untouched for non-auth errors', () => {
    const manager = new CredentialManager(store, () => undefined)
    const reference = { kind: 'model' as const, name: 'DeepSeek' }
    manager.markValid(reference)
    // 与鉴权无关的 TOKEN 用量错误不应把已验证的凭证标记成失效。
    const states = manager.markAuthError(reference, 'max_tokens 8192 exceeds the model limit')
    expect(states[0]).toMatchObject({ id: 'model', status: 'valid' })
    // 真正的鉴权失败仍然会标记为失效。
    manager.markAuthError(reference, 'HTTP 401 invalid access token')
    expect(manager.list()[0]).toMatchObject({ id: 'model', status: 'expired' })
  })
})
