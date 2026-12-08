/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react'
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

// ===== 对话框无障碍与焦点管理 =====
// 所有对话框共享一个栈：只有最顶层对话框响应 Esc / Tab，避免嵌套确认框把下层弹窗一起关掉。
let dialogStack: string[] = []
const FOCUSABLE = 'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])'

/**
 * 统一处理对话框的 Esc 关闭、Tab 焦点循环、打开时聚焦与关闭后焦点归还，
 * 并在打开期间锁定 body 滚动（Electron 窗口内滚动穿透会造成背景页面跟着滚）。
 */
export function useDialogA11y(onClose: () => void): RefObject<HTMLElement | null> {
  const stackId = useId()
  const dialogRef = useRef<HTMLElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const node = dialogRef.current
    if (!node) return
    dialogStack.push(stackId)
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const focusable = () => Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((element) => element.offsetParent !== null || element === document.activeElement)
    const frame = window.requestAnimationFrame(() => {
      const preferred = node.querySelector<HTMLElement>('[data-autofocus]')
      ;(preferred || focusable()[0] || node).focus()
    })
    const onKeyDown = (event: KeyboardEvent) => {
      if (dialogStack[dialogStack.length - 1] !== stackId) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        closeRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const items = focusable()
      if (!items.length) { event.preventDefault(); node.focus(); return }
      const first = items[0]
      const last = items[items.length - 1]
      const inside = node.contains(document.activeElement)
      if (event.shiftKey && (!inside || document.activeElement === first)) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && (!inside || document.activeElement === last)) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.cancelAnimationFrame(frame)
      document.removeEventListener('keydown', onKeyDown, true)
      dialogStack = dialogStack.filter((item) => item !== stackId)
      document.body.style.overflow = previousOverflow
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [stackId])

  return dialogRef
}

export function Modal({ title, subtitle, children, onClose, wide = false, className = '' }: { title: string; subtitle?: string; children: ReactNode; onClose: () => void; wide?: boolean; className?: string }) {
  const titleId = useId()
  const dialogRef = useDialogA11y(onClose)
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section ref={dialogRef} tabIndex={-1} className={`modal ${wide ? 'modal-wide' : ''} ${className}`} role="dialog" aria-modal="true" aria-labelledby={title ? titleId : undefined} aria-label={title ? undefined : '对话框'}>
      {title
        ? <header className="modal-header"><div><h2 id={titleId}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button className="icon-button modal-close-floating" onClick={onClose} aria-label="关闭"><X size={19} /></button></header>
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
