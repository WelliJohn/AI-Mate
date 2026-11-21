/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useState } from 'react'
import { CircleAlert, CircleCheck, KeyRound, LoaderCircle } from 'lucide-react'
import type { CredentialState } from '@shared/types'

interface Props {
  state?: CredentialState
  onExpiryChange: (expiresAt?: number) => Promise<void>
}

function dateValue(timestamp?: number): string {
  if (!timestamp) return ''
  const date = new Date(timestamp)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

export default function CredentialFields({ state, onExpiryChange }: Props) {
  const [saving, setSaving] = useState(false)
  const change = async (value: string) => {
    setSaving(true)
    try { await onExpiryChange(value ? new Date(`${value}T23:59:59`).getTime() : undefined) }
    finally { setSaving(false) }
  }
  const status = state?.status || 'unknown'
  return <div className={`credential-fields ${status}`}>
    <div className="credential-state-line">{saving ? <LoaderCircle size={14} className="spin" /> : status === 'expired' ? <CircleAlert size={14} /> : status === 'valid' ? <CircleCheck size={14} /> : <KeyRound size={14} />}<span>{status === 'expired' ? '凭证已过期或鉴权失效，请更新后重新验证' : status === 'valid' ? '连接已验证，配置将持续复用' : '配置已安全保存，使用时自动复用'}</span></div>
    {state?.reason && status === 'expired' && <p>{state.reason}</p>}
    <div className="credential-expiry"><label>有效期至（可选）</label><input type="date" aria-label="凭证有效期" value={dateValue(state?.expiresAt)} disabled={saving} onChange={(event) => void change(event.target.value)} /><small>留空则不设固定期限；服务返回鉴权失效时仍会提醒。</small></div>
  </div>
}
