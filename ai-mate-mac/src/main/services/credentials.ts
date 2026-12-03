/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { credentialId } from '../../shared/credentials'
import type { CredentialReference, CredentialState } from '../../shared/types'
import { redactSensitive } from './security'
import type { Store } from './store'

const expiryReason = '凭证已到配置的有效期，请重新配置'

export function isCredentialAuthError(value: unknown): boolean {
  const message = value instanceof Error ? value.message : String(value)
  // 不使用裸 `token` 判定，避免把 max_tokens、token limit 等用量/参数错误误判成鉴权失败。
  // token 必须独立成词（负向后顾排除 xxx_token/max_tokens），并且邻近出现鉴权语义
  // 限定词（invalid/expired/revoked/missing/...，限定词可在 token 之前或之后）。
  // HTTP 状态码、unauthorized、SMTP EAUTH/534/535 等保持精准命中。
  return /\b401\b|\b403\b|unauthori[sz]ed|authentication failed|\bEAUTH\b|\b53[45]\b|鉴权失败|invalid[^\n]{0,24}(?:api.?key|credential|client[_ -]?secret)|(?:expired|revoked|missing|malformed|incorrect|bad|invalid)[^\n]{0,24}(?:api.?key|credential|client[_ -]?secret)|(?<![A-Za-z0-9_])token[^\n]{0,24}(?:expired|revoked|invalid|malformed|missing|denied|rejected|bad signature)|(?:expired|revoked|invalid|malformed|missing|incorrect|bad|denied|rejected)[^\n]{0,24}(?<![A-Za-z0-9_])token/i.test(message)
}

export class CredentialManager {
  private timer?: NodeJS.Timeout

  constructor(private store: Store, private onChange: (states: CredentialState[]) => void, private now: () => number = Date.now) {}

  list(): CredentialState[] {
    return this.store.getCredentialStates()
  }

  start(): void {
    this.checkExpirations()
    this.timer = setInterval(() => this.checkExpirations(), 60 * 60 * 1000)
    this.timer.unref()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
  }

  private state(reference: CredentialReference, previous?: CredentialState): CredentialState {
    return {
      id: credentialId(reference.kind, reference.resourceId),
      kind: reference.kind,
      resourceId: reference.resourceId,
      name: reference.name,
      status: previous?.status || 'unknown',
      expiresAt: previous?.expiresAt,
      lastValidatedAt: previous?.lastValidatedAt,
      reason: previous?.reason,
      updatedAt: previous?.updatedAt || this.now(),
    }
  }

  private save(next: CredentialState): CredentialState[] {
    const states = [...this.store.getCredentialStates().filter((item) => item.id !== next.id), next]
    this.store.saveCredentialStates(states)
    this.onChange(states)
    return states
  }

  markConfigured(reference: CredentialReference): CredentialState[] {
    const states = this.store.getCredentialStates()
    const previous = states.find((item) => item.id === credentialId(reference.kind, reference.resourceId))
    return this.save( { ...this.state(reference, previous), status: 'unknown', lastValidatedAt: undefined, reason: undefined, updatedAt: this.now() })
  }

  markValid(reference: CredentialReference): CredentialState[] {
    const states = this.store.getCredentialStates()
    const previous = states.find((item) => item.id === credentialId(reference.kind, reference.resourceId))
    if (previous?.status === 'valid' && previous.name === reference.name && !previous.reason) return states
    return this.save( { ...this.state(reference, previous), status: 'valid', lastValidatedAt: this.now(), reason: undefined, updatedAt: this.now() })
  }

  /**
   * 凭证密文无法解密（签名变化 / 钥匙串变化 / 密文损坏）。
   * 与鉴权失败不同，这类问题重试网络没有意义，必须重新填写凭证，因此不做错误文案匹配。
   */
  markInvalid(reference: CredentialReference, error: unknown): CredentialState[] {
    const states = this.store.getCredentialStates()
    const previous = states.find((item) => item.id === credentialId(reference.kind, reference.resourceId))
    const reason = String(redactSensitive(error instanceof Error ? error.message : String(error))).slice(0, 500)
    return this.save({
      ...this.state(reference, previous),
      status: 'expired',
      reason: reason || '本地凭证已失效，请重新填写',
      updatedAt: this.now(),
    })
  }

  markAuthError(reference: CredentialReference, error: unknown): CredentialState[] {    // 精准命中：只有确属鉴权失败的错误才把凭证标记为失效，避免无关 TOKEN
    // （用量、限流、max_tokens 参数等）误伤正常凭证。调用方已先行判断，
    // 这里再兜底一次，保证该方法本身的契约安全。
    if (!isCredentialAuthError(error)) return this.list()
    const states = this.store.getCredentialStates()
    const previous = states.find((item) => item.id === credentialId(reference.kind, reference.resourceId))
    if (previous?.status === 'expired' && previous.name === reference.name) return states
    const reason = String(redactSensitive(error instanceof Error ? error.message : String(error))).slice(0, 500)
    return this.save( { ...this.state(reference, previous), status: 'expired', reason: reason || '第三方服务鉴权失败，请重新配置', updatedAt: this.now() })
  }

  setExpiry(reference: CredentialReference, expiresAt?: number): CredentialState[] {
    const states = this.store.getCredentialStates()
    const previous = states.find((item) => item.id === credentialId(reference.kind, reference.resourceId))
    const validExpiry = expiresAt && Number.isFinite(expiresAt) && expiresAt > 0 ? Math.trunc(expiresAt) : undefined
    const expired = Boolean(validExpiry && validExpiry <= this.now())
    const status = expired ? 'expired' : previous?.reason === expiryReason ? 'unknown' : previous?.status || 'unknown'
    return this.save( { ...this.state(reference, previous), status, expiresAt: validExpiry, reason: expired ? expiryReason : previous?.reason === expiryReason ? undefined : previous?.reason, updatedAt: this.now() })
  }

  remove(reference: CredentialReference): CredentialState[] {
    const id = credentialId(reference.kind, reference.resourceId)
    const states = this.store.getCredentialStates().filter((item) => item.id !== id)
    this.store.saveCredentialStates(states)
    this.onChange(states)
    return states
  }

  checkExpirations(): CredentialState[] {
    const states = this.store.getCredentialStates()
    let changed = false
    const next = states.map((item) => {
      if (!item.expiresAt || item.expiresAt > this.now() || item.status === 'expired') return item
      changed = true
      return { ...item, status: 'expired' as const, reason: expiryReason, updatedAt: this.now() }
    })
    if (changed) {
      this.store.saveCredentialStates(next)
      this.onChange(next)
    }
    return next
  }
}
