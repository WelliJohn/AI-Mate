/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useEffect, useState } from 'react'
import { CheckCircle2, Download, LoaderCircle, RefreshCw, TriangleAlert } from 'lucide-react'
import type { UpdateState } from '@shared/types'

const INITIAL: UpdateState = { status: 'idle', message: '' }

// 关于产品页内的应用更新卡片：检查 GitHub Releases 上的新版本，确认后下载并重启安装。
export default function UpdatePanel({ version }: { version: string }) {
  const [state, setState] = useState<UpdateState>(INITIAL)
  const [busy, setBusy] = useState(false)

  useEffect(() => window.desktop.onUpdateState(setState), [])

  async function check(): Promise<void> {
    setBusy(true)
    try {
      setState(await window.desktop.checkForUpdates())
    } finally {
      setBusy(false)
    }
  }

  async function download(): Promise<void> {
    setBusy(true)
    try {
      setState(await window.desktop.downloadUpdate())
    } finally {
      setBusy(false)
    }
  }

  const statusIcon = {
    checking: <LoaderCircle size={16} className="spin" />,
    downloading: <LoaderCircle size={16} className="spin" />,
    available: <TriangleAlert size={16} />,
    downloaded: <CheckCircle2 size={16} />,
    error: <TriangleAlert size={16} />,
    'not-available': <CheckCircle2 size={16} />,
    idle: <RefreshCw size={16} />,
  }[state.status]

  return (
    <div className={`update-card update-${state.status}`}>
      <div className="update-card-head">
        <div className="update-card-title">
          <span className="update-icon">{statusIcon}</span>
          <div>
            <strong>软件更新</strong>
            <p>{state.message || `当前版本 ${version}，可手动检查新版本。`}</p>
          </div>
        </div>
        <div className="update-actions">
          {state.status === 'available' && (
            <button className="primary-button" disabled={busy} onClick={download}>
              <Download size={15} />下载更新
            </button>
          )}
          {state.status === 'downloaded' && (
            <button className="primary-button" onClick={() => window.desktop.quitAndInstall()}>
              重启并安装
            </button>
          )}
          {state.status !== 'available' && state.status !== 'downloaded' && state.status !== 'downloading' && (
            <button className="secondary-button" disabled={busy || state.status === 'checking'} onClick={check}>
              <RefreshCw size={15} />检查更新
            </button>
          )}
          {state.status === 'downloading' && (
            <span className="update-progress">{Math.round(state.progress ?? 0)}%</span>
          )}
        </div>
      </div>
      {state.status === 'downloading' && (
        <div className="update-progress-bar">
          <div className="update-progress-fill" style={{ width: `${state.progress ?? 0}%` }} />
        </div>
      )}
    </div>
  )
}
