/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { createContext, useCallback, useContext, useId, useRef, useState, type ReactNode } from 'react'
import { CircleAlert } from 'lucide-react'
import { useDialogA11y } from './ui'

export interface ConfirmOptions {
  title: string
  message: string
  /** 可选的补充说明，用于高风险操作列出后果。 */
  detail?: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
}

type ConfirmHandler = (options: ConfirmOptions) => Promise<boolean>

const fallback: ConfirmHandler = (options) => Promise.resolve(
  typeof window !== 'undefined' && typeof window.confirm === 'function'
    ? window.confirm(`${options.title}\n\n${options.message}${options.detail ? `\n${options.detail}` : ''}`)
    : false,
)

const ConfirmContext = createContext<ConfirmHandler>(fallback)

/**
 * 应用内统一确认弹窗。相比 window.confirm：可被样式系统覆盖、支持危险操作强调、
 * 可键盘操作且不会阻塞渲染进程。未挂载 Provider 时回退到原生 confirm，保证渐进可用。
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<ConfirmOptions | null>(null)
  const resolver = useRef<((value: boolean) => void) | null>(null)

  const confirm = useCallback<ConfirmHandler>((options) => {
    resolver.current?.(false)
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve
      setRequest(options)
    })
  }, [])

  const settle = useCallback((value: boolean) => {
    const resolve = resolver.current
    resolver.current = null
    setRequest(null)
    resolve?.(value)
  }, [])

  return <ConfirmContext.Provider value={confirm}>
    {children}
    {request && <ConfirmDialog options={request} onCancel={() => settle(false)} onConfirm={() => settle(true)} />}
  </ConfirmContext.Provider>
}

export function useConfirm(): ConfirmHandler {
  return useContext(ConfirmContext)
}

export function ConfirmDialog({ options, onCancel, onConfirm }: { options: ConfirmOptions; onCancel: () => void; onConfirm: () => void }) {
  const titleId = useId()
  const messageId = useId()
  const dialogRef = useDialogA11y(onCancel)
  return <div className="modal-backdrop confirm-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel() }}>
    <section ref={dialogRef} tabIndex={-1} className="modal confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={messageId}>
      <div className="confirm-body">
        <span className={`confirm-icon ${options.danger ? 'danger' : ''}`}><CircleAlert size={22} /></span>
        <div className="confirm-copy">
          <h2 id={titleId}>{options.title}</h2>
          <p id={messageId}>{options.message}</p>
          {options.detail && <small>{options.detail}</small>}
        </div>
      </div>
      <div className="confirm-actions">
        <button className="secondary-button" data-autofocus onClick={onCancel}>{options.cancelLabel || '取消'}</button>
        <button className={options.danger ? 'danger-button' : 'primary-button'} onClick={onConfirm}>{options.confirmLabel || '确定'}</button>
      </div>
    </section>
  </div>
}
