/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { randomUUID } from 'node:crypto'
import type { BrowserWindow } from 'electron'
import type { PermissionDecision, PermissionPromptRequest, PermissionRequest } from '../../shared/types'

export class PermissionDialogManager {
  private pending = new Map<string, (decision: PermissionDecision) => void>()

  constructor(private getWindow: () => BrowserWindow | null) {}

  async prompt(request: PermissionRequest): Promise<PermissionDecision> {
    const win = this.getWindow()
    if (!win || win.isDestroyed()) return 'deny'
    const payload: PermissionPromptRequest = { ...request, id: randomUUID() }
    return new Promise<PermissionDecision>((resolve) => {
      this.pending.set(payload.id, resolve)
      try { win.webContents.send('permission:request', payload) } catch {
        this.pending.delete(payload.id)
        resolve('deny')
      }
    })
  }

  respond(id: string, decision: PermissionDecision): void {
    const resolve = this.pending.get(id)
    if (!resolve) return
    this.pending.delete(id)
    resolve(decision)
  }

  closeAll(): void {
    for (const resolve of this.pending.values()) resolve('deny')
    this.pending.clear()
  }
}
