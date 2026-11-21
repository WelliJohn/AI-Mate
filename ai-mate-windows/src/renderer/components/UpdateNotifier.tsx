import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle2, CircleAlert, Download, LoaderCircle, RefreshCw, Rocket, ShieldAlert } from 'lucide-react'
import type { AppUpdateState } from '@shared/types'

function formatBytes(value: number): string {
  if (!value) return '0 MB'
  return `${(value / 1024 / 1024).toFixed(value > 100 * 1024 * 1024 ? 0 : 1)} MB`
}

/**
 * 客户端自更新入口与弹窗。状态完全由主进程 WindowsUpdateManager 驱动。
 * 强制更新（state.forceUpdate）时弹窗不可关闭、无“稍后”按钮，不更新无法继续。
 */
export default function UpdateNotifier({ notify, visible = true }: { notify: (text: string, error?: boolean) => void; visible?: boolean }) {
  const [state, setState] = useState<AppUpdateState | null>(null)
  const [open, setOpen] = useState(false)
  const manualRef = useRef(false)
  const dismissedVersion = useRef<string | undefined>(undefined)
  const revisionRef = useRef(-1)

  const applyState = useCallback((next: AppUpdateState) => {
    if (next.revision < revisionRef.current) return
    revisionRef.current = next.revision
    setState(next)
    if (next.phase === 'available' || next.phase === 'downloaded') {
      // 强制更新始终弹窗；非强制仅在未忽略该版本或手动检查时弹窗。
      if (next.forceUpdate || manualRef.current || dismissedVersion.current !== next.latestVersion) {
        setOpen(true)
      }
    }
  }, [])

  useEffect(() => {
    let mounted = true
    const unsubscribe = window.desktop.onUpdateEvent((event) => { if (mounted) applyState(event.state) })
    void window.desktop.getAppUpdateState().then((snapshot) => { if (mounted) applyState(snapshot) }).catch(() => undefined)
    return () => { mounted = false; unsubscribe() }
  }, [applyState])

  const checkManually = useCallback(async () => {
    if (!state) return
    dismissedVersion.current = undefined
    manualRef.current = true
    setOpen(true)
    if (['available', 'downloading', 'downloaded'].includes(state.phase)) { manualRef.current = false; return }
    try {
      await window.desktop.checkForAppUpdates(true)
    } catch (error) {
      setOpen(false)
      notify(String(error), true)
    } finally {
      manualRef.current = false
    }
  }, [state, notify])

  const startDownload = useCallback(async () => {
    try { await window.desktop.downloadAppUpdate() }
    catch (error) { notify(String(error), true) }
  }, [notify])

  const install = useCallback(() => {
    window.desktop.installAppUpdate().catch((error) => notify(String(error), true))
  }, [notify])

  const close = useCallback(() => {
    if (!state || state.forceUpdate) return // 强制更新禁止关闭
    if (state.phase === 'checking') return
    if (state.latestVersion) dismissedVersion.current = state.latestVersion
    manualRef.current = false
    setOpen(false)
  }, [state])

  if (!visible) return null
  const phase = state?.phase || 'idle'
  const busy = phase === 'checking' || phase === 'downloading'
  const forced = state?.forceUpdate === true
  const entryLabel = phase === 'downloaded'
    ? '重启以更新'
    : phase === 'available'
      ? (forced ? '必须更新' : '发现新版本')
      : phase === 'downloading'
        ? `下载 ${Math.round(state?.progress.percent || 0)}%`
        : phase === 'checking' ? '检查中…' : '检查更新'
  const title = phase === 'downloaded' ? '新版本已就绪'
    : phase === 'downloading' ? '正在下载更新'
      : phase === 'up-to-date' ? '当前已是最新'
        : phase === 'error' ? '暂时无法更新'
          : phase === 'available' ? `发现新版本 v${state?.latestVersion}` : '正在检查更新'

  const entryButton = (
    <button className={`settings-link update-entry is-${phase}`} title={`${entryLabel} · 客户端更新`} onClick={() => void checkManually()}>
      <RefreshCw size={16} className={busy ? 'spin' : ''} /><span className="settings-label">{entryLabel}</span>
      {(phase === 'available' || phase === 'downloaded') && <span className="update-entry-dot" aria-hidden="true" />}
    </button>
  )
  const sidebarBottom = typeof document !== 'undefined' ? document.querySelector('.sidebar-bottom') : null

  return <>
    {sidebarBottom ? createPortal(entryButton, sidebarBottom) : entryButton}
    {open && (
      <div className={`modal-backdrop update-backdrop${forced ? ' is-forced' : ''}`} onMouseDown={(event) => { if (event.target === event.currentTarget && !forced) close() }}>
        <section className="modal update-modal" role="dialog" aria-modal="true" aria-label={title}>
          <header className="modal-header">
            <div>
              <h2>{forced && <ShieldAlert size={18} className="update-force-icon" />}{title}</h2>
              <p>客户端安全更新 · 当前 v{state?.currentVersion || '—'}{forced ? ' · 必须更新后才能继续使用' : ''}</p>
            </div>
            {!forced && <button className="icon-button" aria-label="关闭" onClick={close}>×</button>}
          </header>
          <div className="modal-body update-modal-body">
            {(phase === 'idle' || phase === 'checking') && (
              <div className="update-status-panel"><LoaderCircle className="spin" size={28} /><h3>正在连接更新服务</h3><p>核对最新版本与安装包信息，请稍候。</p></div>
            )}
            {phase === 'up-to-date' && (
              <div className="update-status-panel success"><CheckCircle2 size={30} /><h3>v{state?.currentVersion} 已是最新版本</h3><p>无需更新，你可以继续当前工作。</p><button className="secondary-button" onClick={() => setOpen(false)}>完成</button></div>
            )}
            {phase === 'error' && (
              <div className="update-status-panel error"><CircleAlert size={30} /><h3>这次更新没有完成</h3><p>{state?.message || '请检查网络后重试。'}</p><div className="modal-actions"><button className="secondary-button" onClick={close}>稍后重试</button><button className="primary-button" onClick={() => void checkManually()}><RefreshCw size={15} />重新检查</button></div></div>
            )}
            {phase === 'available' && <>
              <div className="update-version-card">
                <span className="update-hero-icon"><Download size={23} /></span>
                <div><small>当前版本 v{state?.currentVersion}</small><strong>新版本 v{state?.latestVersion}</strong></div>
                {forced
                  ? <span className="update-version-badge forced">必须更新</span>
                  : <span className="update-version-badge">可更新</span>}
              </div>
              <p className="update-description">安装包下载后会自动进行 SHA-256 完整性校验，确认重启前不会影响当前工作。</p>
              {state?.releaseNotes && <pre className="update-notes">{state.releaseNotes}</pre>}
              <div className="modal-actions">
                {!forced && <button className="secondary-button" onClick={close}>稍后再说</button>}
                <button className="primary-button" onClick={() => void startDownload()}><Download size={15} />下载更新</button>
              </div>
            </>}
            {phase === 'downloading' && (
              <div className="update-progress">
                <div className="update-progress-heading"><strong>{Math.round(state?.progress.percent || 0)}%</strong><span>{state?.progress.bytesPerSecond ? `${formatBytes(state.progress.bytesPerSecond)}/s` : '正在准备下载'}</span></div>
                <div className="update-progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(state?.progress.percent || 0)}><span style={{ width: `${state?.progress.percent || 0}%` }} /></div>
                <p>已下载 {formatBytes(state?.progress.transferred || 0)} / {formatBytes(state?.progress.total || 0)}</p>
                {!forced && <small>可转到后台继续下载，完成后从侧栏打开安装提示。</small>}
                {!forced && <button className="secondary-button" onClick={close}>后台下载</button>}
              </div>
            )}
            {phase === 'downloaded' && <>
              <div className="update-status-panel success"><CheckCircle2 size={30} /><h3>v{state?.latestVersion} 已通过下载校验</h3><p>重启后完成安装；进行中的任务会先停止，已保存的数据不会丢失。</p></div>
              <div className="modal-actions">
                {!forced && <button className="secondary-button" onClick={close}>稍后重启</button>}
                <button className="primary-button" onClick={install}><Rocket size={15} />重启并安装</button>
              </div>
            </>}
          </div>
        </section>
      </div>
    )}
  </>
}
