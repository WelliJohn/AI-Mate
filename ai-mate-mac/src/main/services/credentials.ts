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
  return /\b401\b|\b403\b|unauthori[sz]ed|invalid.{0,24}(api.?key|token|credential)|incorrect.{0,24}api.?key|authentication failed|\bEAUTH\b|\b53[45]\b|鉴权失败/i.test(message)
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

  markAuthError(reference: CredentialReference, error: unknown): CredentialState[] {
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
