/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useEffect, useState } from 'react'
import { CheckCircle2, Download, ExternalLink, LoaderCircle, RefreshCw, ShieldAlert, TriangleAlert } from 'lucide-react'
import type { UpdateState } from '@shared/types'
import { isMac, isWindows } from '@shared/platform'

const INITIAL: UpdateState = { status: 'idle', message: '' }

// 关于产品页内的应用更新卡片：检查 GitHub Releases 上的新版本。
// 已签名构建可应用内下载安装；未签名 / ad-hoc 预览版只检查版本并引导到发布页手动下载。
export default function UpdatePanel({ version }: { version: string }) {
  const [state, setState] = useState<UpdateState>(INITIAL)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const unsubscribe = window.desktop.onUpdateState(setState)
    let mounted = true
    // 启动时的签名检测结果可能早于本组件挂载，主动拉取一次以正确展示「未签名预览版」标识。
    window.desktop.getBuildTrust()
      .then((trust) => {
        if (mounted) setState((current) => ({ ...current, mode: trust.manualUpdate ? 'manual' : 'auto', unsigned: !trust.signed }))
      })
      .catch(() => undefined)
    return () => { mounted = false; unsubscribe() }
  }, [])

  const manual = state.mode === 'manual'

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

  async function openRelease(): Promise<void> {
    await window.desktop.openReleasePage(state.version)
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
    <div className={`update-card update-${state.status} ${manual ? 'update-manual' : ''}`}>
      <div className="update-card-head">
        <div className="update-card-title">
          <span className="update-icon">{statusIcon}</span>
          <div>
            <strong>
              软件更新
              {manual && <span className="update-badge"><ShieldAlert size={11} />{state.unsigned ? '未签名预览版' : '手动更新'}</span>}
            </strong>
            <p>{state.message || `当前版本 ${version}，可手动检查新版本。`}</p>
          </div>
        </div>
        <div className="update-actions">
          {state.status === 'available' && manual && (
            <button className="primary-button" onClick={() => void openRelease()}>
              <ExternalLink size={15} />打开发布页下载
            </button>
          )}
          {state.status === 'available' && !manual && (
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
      {state.releaseNotes && (state.status === 'available' || state.status === 'downloaded') && (
        <div className="update-notes">
          <strong>更新内容</strong>
          <pre>{state.releaseNotes.length > 600 ? `${state.releaseNotes.slice(0, 600)}…` : state.releaseNotes}</pre>
        </div>
      )}
      {manual && state.status !== 'downloading' && (
        <p className="update-manual-hint">
          当前构建未使用正式代码签名，更新需手动下载安装包覆盖安装。
          {isMac() && 'macOS 如提示「已损坏」，请在系统设置 → 隐私与安全性中选择「仍要打开」。'}
          {isWindows() && 'Windows 如提示「Windows 已保护你的电脑」，请选择「更多信息 → 仍要运行」。'}
          {' '}也可参考「偏好设置 → 安装与帮助」。
        </p>
      )}
    </div>
  )
}
