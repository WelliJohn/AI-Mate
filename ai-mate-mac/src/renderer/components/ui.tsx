/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { ReactNode } from 'react'
import { Bot, Check, ChevronRight, LoaderCircle, Sparkles, X } from 'lucide-react'
import type { AgentDefinition, AgentId } from '@shared/types'

export function Logo({ compact = false }: { compact?: boolean }) {
  return <div className={`brand ${compact ? 'brand-compact' : ''}`}>
    <div className="brand-mark"><Sparkles size={20} strokeWidth={2.4} /></div>
    {!compact && <div><strong>AI <span>Mate</span></strong><small>你的 AI 办公伙伴</small></div>}
  </div>
}

export function AgentAvatar({ agent, size = 'normal' }: { agent?: AgentDefinition; size?: 'small' | 'normal' | 'large' }) {
  return <div className={`agent-avatar agent-avatar-${size}`} style={{ background: agent?.color || '#6c5ce7' }}>
    {!agent || agent.id === 'coordinator' ? <Sparkles size={size === 'small' ? 13 : 17} /> : <Bot size={size === 'small' ? 13 : 17} />}
  </div>
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (checked: boolean) => void; label?: string }) {
  return <label className="toggle-field">
    <button type="button" role="switch" aria-checked={checked} aria-label={label || '切换'} className={`toggle ${checked ? 'is-on' : ''}`} onClick={() => onChange(!checked)}><span /></button>
    {label && <span>{label}</span>}
  </label>
}

export function Modal({ title, subtitle, children, onClose, wide = false, className = '' }: { title: string; subtitle?: string; children: ReactNode; onClose: () => void; wide?: boolean; className?: string }) {
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className={`modal ${wide ? 'modal-wide' : ''} ${className}`} role="dialog" aria-modal="true" aria-label={title || '对话框'}>
      {title
        ? <header className="modal-header"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button className="icon-button modal-close-floating" onClick={onClose} aria-label="关闭"><X size={19} /></button></header>
        : <button className="icon-button modal-close-floating headless-close" onClick={onClose} aria-label="关闭"><X size={19} /></button>}
      <div className="modal-body">{children}</div>
    </section>
  </div>
}

export function PageHeader({ eyebrow, title, description, action }: { eyebrow?: string; title: string; description: string; action?: ReactNode }) {
  return <header className="page-header"><div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h1>{title}</h1><p>{description}</p></div>{action}</header>
}

export function StatusIcon({ status }: { status: string }) {
  if (status === 'running' || status === 'planning') return <LoaderCircle className="spin" size={15} />
  if (status === 'completed') return <Check size={15} />
  return <ChevronRight size={15} />
}

export function AgentBadge({ id, agents }: { id?: AgentId; agents: AgentDefinition[] }) {
  const agent = agents.find((item) => item.id === id)
  if (!agent) return null
  return <span className="agent-badge"><span style={{ background: agent.color }} />{agent.name}</span>
}
