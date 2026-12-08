/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { AudioLines, Blocks, Bot, CheckCircle2, CircleAlert, Film, FolderLock, LoaderCircle, MessageSquareText, PanelLeftClose, PanelLeftOpen, Plus, RotateCw, Settings2, ShieldAlert, ShieldCheck, Sparkles, Workflow, X, CalendarClock } from 'lucide-react'
import type { Activity, AgentMode, AppSettings, Attachment, BootstrapData, CredentialReference, CredentialState, NotificationChannel, PendingMessage, PermissionDecision, PermissionPromptRequest, ProviderProfile, RunEvent, Session, Subtask, Workflow as WorkflowType } from '@shared/types'
import { Logo, Modal } from './components/ui'
import { mergeSessionMetadata } from '@shared/data'
import Workbench from './components/Workbench'
import WorkflowsPage from './pages/WorkflowsPage'
import SkillsPage from './pages/SkillsPage'
import AgentsPage from './pages/AgentsPage'
import ConnectionsPage from './pages/ConnectionsPage'
import FilesPage from './pages/FilesPage'
import SchedulesPage from './pages/SchedulesPage'
import MeetingsPage from './pages/MeetingsPage'
import VideosPage from './pages/VideosPage'
import SettingsPage, { type SettingsTab } from './pages/SettingsPage'
import PermissionDialog from './components/PermissionDialog'
import ProviderPanel from './components/ProviderPanel'
import { setDesktopPlatform, hasPrimaryModifier, keyStoreName, modKeyLabel } from '@shared/platform'

type View = 'workbench' | 'meetings' | 'videos' | 'workflows' | 'skills' | 'agents' | 'connections' | 'files' | 'schedules' | 'settings'
const navigation = [
  { id: 'workbench' as const, name: '智能办公', icon: MessageSquareText },
  { id: 'meetings' as const, name: '会议纪要', icon: AudioLines },
  { id: 'videos' as const, name: '文生视频', icon: Film },
  { id: 'workflows' as const, name: '工作流', icon: Workflow },
  { id: 'schedules' as const, name: '定时任务', icon: CalendarClock },
]
const resources = [
  { id: 'skills' as const, name: '技能中心', icon: Blocks },
  { id: 'agents' as const, name: 'AI 团队', icon: Bot },
  { id: 'connections' as const, name: '应用连接', icon: Sparkles },
  { id: 'files' as const, name: '我的文件', icon: FolderLock },
]

function currentModelKey(providers: ProviderProfile[]): string {
  const active = providers.find((p) => p.activeModelId) || providers[0]
  if (!active) return ''
  const modelId = active.activeModelId || active.models[0]?.id || ''
  return modelId ? `${active.id}::${modelId}` : ''
}

export default function App() {
  const [data, setData] = useState<BootstrapData | null>(null)
  const [providers, setProviders] = useState<ProviderProfile[]>([])
  const [view, setView] = useState<View>('workbench')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => window.localStorage.getItem('sidebar-collapsed') === 'true')
  const [fileLocation, setFileLocation] = useState<string | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [activities, setActivities] = useState<Record<string, Activity[]>>({})
  const [subtasks, setSubtasks] = useState<Record<string, Subtask[]>>({})
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null)
  const [showOnboarding, setShowOnboarding] = useState(false)
  const [credentialNoticeDismissed, setCredentialNoticeDismissed] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [toast, setToast] = useState<{ text: string; error: boolean; settingsTab?: SettingsTab } | null>(null)
  const [permissionRequest, setPermissionRequest] = useState<PermissionPromptRequest | null>(null)
  const initialized = useRef(false)
  const runIds = useRef<Record<string, string>>({})
  const notify = useCallback((text: string, error = false) => setToast({ text: cleanError(text), error }), [])
  // 当前对话运行期间输入的消息先进入待发送队列，等本轮任务结束后按顺序自动发送。
  const pendingRef = useRef<Record<string, PendingMessage[]>>({})
  const [pendingSends, setPendingSends] = useState<Record<string, PendingMessage[]>>({})
  const sessionsRef = useRef<Session[]>([])
  const activeRunsRef = useRef<Set<string>>(new Set())
  const flushPendingRef = useRef<(sessionId: string) => void>(() => {})
  const commitPending = useCallback((next: Record<string, PendingMessage[]>) => {
    pendingRef.current = next
    setPendingSends(next)
  }, [])
  const removePending = useCallback((sessionId: string, itemId: string) => {
    commitPending({ ...pendingRef.current, [sessionId]: (pendingRef.current[sessionId] || []).filter((item) => item.id !== itemId) })
  }, [commitPending])
  useEffect(() => { sessionsRef.current = data?.sessions || [] }, [data?.sessions])

  const hasProvider = providers.some((p) => (p.activeModelId || p.models[0]?.id))
  const currentModel = currentModelKey(providers)

  const respondPermission = useCallback(async (decision: PermissionDecision) => {
    if (!permissionRequest) return
    const id = permissionRequest.id
    setPermissionRequest(null)
    try { await window.desktop.respondPermission(id, decision) }
    catch (error) { notify(String(error), true) }
  }, [permissionRequest, notify])

  const flushPending = useCallback((sessionId: string) => {
    const queue = pendingRef.current[sessionId]
    if (!queue?.length) return
    const [item, ...rest] = queue
    commitPending({ ...pendingRef.current, [sessionId]: rest })
    const requeue = () => commitPending({ ...pendingRef.current, [sessionId]: [item, ...(pendingRef.current[sessionId] || [])] })
    void window.desktop.sendMessage(sessionId, item.input, item.attachments, item.skillIds).catch((error) => {
      const message = cleanError(String(error))
      requeue()
      // 主进程刚结束上一轮时可能仍短暂持有运行中的控制器，稍后重试即可。
      if (/已有任务在运行/.test(message)) {
        window.setTimeout(() => flushPendingRef.current(sessionId), 800)
        return
      }
      notify(`待发送消息自动发送失败：${message}`, true)
    })
  }, [commitPending, notify])
  useEffect(() => { flushPendingRef.current = flushPending }, [flushPending])

  const sendMessage = useCallback((id: string, input: string, attachments: Attachment[], skillIds?: string[]) => {
    const enqueue = () => {
      const item: PendingMessage = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, input, attachments, skillIds }
      commitPending({ ...pendingRef.current, [id]: [...(pendingRef.current[id] || []), item] })
      notify('已加入待发送列表，当前任务完成后自动发送')
    }
    const session = sessionsRef.current.find((item) => item.id === id)
    if (activeRunsRef.current.has(id) || session?.status === 'running' || session?.status === 'planning') {
      enqueue()
      return Promise.resolve()
    }
    return window.desktop.sendMessage(id, input, attachments, skillIds).catch((error) => {
      // 状态事件存在瞬时延迟时，主进程会以“已有任务在运行”拒绝，这里兜底转存为待发送。
      if (/已有任务在运行/.test(cleanError(String(error)))) {
        enqueue()
        return
      }
      throw error
    })
  }, [commitPending, notify])

  const reportLoadFailure = useCallback((message: string) => setLoadError(cleanError(message)), [])
  const loadBootstrap = useCallback(async () => {
    setLoadError(null)
    try {
      const bootstrap = await window.desktop.getBootstrap()
      setDesktopPlatform(bootstrap.platform)
      setData(bootstrap)
      setProviders(bootstrap.providers)
      setActiveId(bootstrap.sessions[0]?.id || null)
      const ready = bootstrap.providers.some((p) => (p.activeModelId || p.models[0]?.id))
      if (!ready) setShowOnboarding(true)
    } catch (error) { reportLoadFailure(String(error)) }
  }, [reportLoadFailure])

  useEffect(() => { if (toast) { const timer = setTimeout(() => setToast(null), errorDuration(toast.text)); return () => clearTimeout(timer) } }, [toast])
  useEffect(() => { window.localStorage.setItem('sidebar-collapsed', String(sidebarCollapsed)) }, [sidebarCollapsed])

  useEffect(() => {
    if (initialized.current) return
    initialized.current = true
    void loadBootstrap()
  }, [loadBootstrap])

  const handleProvidersChange = useCallback((list: ProviderProfile[]) => {
    setProviders(list)
    setData((current) => current ? { ...current, providers: list } : current)
    if (list.some((p) => (p.activeModelId || p.models[0]?.id))) setShowOnboarding(false)
  }, [])

  useEffect(() => window.desktop.onScheduleFocus(() => setView('schedules')), [])
  useEffect(() => window.desktop.onPermissionRequest(setPermissionRequest), [])
  useEffect(() => window.desktop.onRunEvent((event: RunEvent) => {
    if (event.type === 'activity') setActivities((current) => {
      const log = [...(current[event.sessionId] || [])]
      const index = log.findIndex((item) => item.id === event.activity.id)
      if (index >= 0) log[index] = event.activity
      else log.push(event.activity)
      return { ...current, [event.sessionId]: log }
    })
    if (event.type === 'done') setActivities((current) => ({
      ...current,
      [event.sessionId]: (current[event.sessionId] || []).map((activity) => activity.runId === event.runId && activity.status === 'running' ? { ...activity, status: event.status === 'completed' ? 'completed' : 'failed' } : activity),
    }))
    if (event.type === 'subtasks') setSubtasks((current) => ({ ...current, [event.sessionId]: event.subtasks }))
    if (event.type === 'status' && (event.status === 'planning' || event.status === 'running')) {
      activeRunsRef.current.add(event.sessionId)
    }
    if (event.type === 'status' && (event.status === 'planning' || event.status === 'running') && runIds.current[event.sessionId] !== event.runId) {
      runIds.current[event.sessionId] = event.runId
      setSubtasks((current) => ({ ...current, [event.sessionId]: [] }))
      setActivities((current) => ({ ...current, [event.sessionId]: [] }))
    }
    if (event.type === 'message' || event.type === 'status' || event.type === 'done') {
      setData((current) => current ? { ...current, sessions: current.sessions.map((session) => {
        if (session.id !== event.sessionId) return session
        if (event.type === 'message') {
          const exists = session.messages.some((message) => message.id === event.message.id)
          return { ...session, messages: exists ? session.messages.map((message) => message.id === event.message.id ? event.message : message) : [...session.messages, event.message], updatedAt: Date.now() }
        }
        return { ...session, status: event.status }
      }) } : current)
    }
    if (event.type === 'done') {
      activeRunsRef.current.delete(event.sessionId)
      flushPending(event.sessionId)
    }
  }), [flushPending])

  const endSession = useCallback(async (id: string | null) => {
    if (!id) return
    try {
      const updated = await window.desktop.closeSession(id)
      if (updated) setData((current) => current ? { ...current, sessions: current.sessions.map((session) => session.id === id ? mergeSessionMetadata(session, updated) : session) } : current)
    } catch (error) { notify(String(error), true) }
  }, [notify])

  const selectSession = useCallback(async (id: string) => {
    if (id !== activeId) await endSession(activeId)
    setActiveId(id)
  }, [activeId, endSession])

  const createSession = useCallback(async (mode: AgentMode = 'agent') => {
    if (!data) return
    if (!hasProvider) { setShowOnboarding(true); notify('请先配置一个模型服务', true); return }
    try {
      await endSession(activeId)
      const created = await window.desktop.createSession(mode)
      setData((current) => current ? { ...current, sessions: [created, ...current.sessions] } : current)
      setActiveId(created.id); setView('workbench')
    } catch (error) { notify(String(error), true) }
  }, [activeId, data, endSession, hasProvider, notify])

  // Windows/Linux 应用菜单回调（macOS 由原生菜单与渲染层快捷键处理）。
  useEffect(() => window.desktop.onMenuNewTask(() => { void createSession() }), [createSession])
  useEffect(() => window.desktop.onMenuAbout(() => setSettingsTab('about')), [])

  const deleteSession = async (id: string) => {
    if (!data) return
    try {
      await window.desktop.deleteSession(id)
      const remaining = data.sessions.filter((session) => session.id !== id)
      setData({ ...data, sessions: remaining })
      if (pendingRef.current[id]?.length) {
        const next = { ...pendingRef.current }
        delete next[id]
        commitPending(next)
      }
      if (activeId === id) setActiveId(remaining[0]?.id || null)
      notify('会话已删除')
    } catch (error) { notify(String(error), true) }
  }

  const updateSession = async (id: string, patch: Partial<Pick<Session, 'title' | 'mode' | 'executionMode' | 'permissionMode' | 'workspace'>>) => {
    if (!data) return
    try {
      const updated = await window.desktop.updateSession(id, patch)
      setData((current) => current ? {
        ...current,
        sessions: current.sessions.map((session) => session.id === id ? mergeSessionMetadata(session, updated) : session),
        settings: patch.workspace ? { ...current.settings, workspaceRoots: [...new Set([...current.settings.workspaceRoots, patch.workspace])] } : current.settings,
      } : current)
    } catch (error) { notify(String(error), true) }
  }

  const regenerateMessage = async (id: string, messageId: string) => {
    try {
      const updated = await window.desktop.regenerateMessage(id, messageId)
      setData((current) => current ? { ...current, sessions: current.sessions.map((session) => session.id === id ? { ...session, messages: updated.messages, status: updated.status, updatedAt: updated.updatedAt } : session) } : current)
    } catch (error) { notify(String(error), true) }
  }

  const saveSettings = useCallback(async (settings: AppSettings, emailPassword?: string) => {
    try {
      const saved = await window.desktop.saveSettings(settings, emailPassword)
      setData((current) => current ? { ...current, settings: saved } : current)
      notify('设置已安全保存')
    } catch (error) { notify(String(error), true); throw error }
  }, [notify])

  const changeModel = useCallback(async (providerId: string, modelId: string) => {
    try {
      const updated = await window.desktop.setActiveModel(providerId, modelId)
      await window.desktop.setActiveProvider(providerId)
      setProviders((current) => current.map((p) => p.id === providerId ? updated : p))
      notify(`已切换模型：${updated.name} / ${modelId}`)
    } catch (error) { notify(String(error), true); throw error }
  }, [notify])

  const configureNotifications = useCallback((channel: NotificationChannel) => {
    const name = channel === 'email' ? '邮箱' : channel === 'dingtalk' ? '钉钉' : '飞书'
    setSettingsTab('basic')
    notify(`请在工作台的通知渠道中完成${name}连接测试，再返回定时任务选择`)
  }, [notify])

  const runWorkflow = async (workflow: WorkflowType, input?: string) => {
    if (!data) return
    if (!hasProvider) { setShowOnboarding(true); notify('请先配置一个模型服务', true); return }
    let sessionId = activeId
    const current = data.sessions.find((session) => session.id === sessionId)
    if (!current || current.status === 'running' || current.status === 'planning') {
      await endSession(activeId)
      const created = await window.desktop.createSession(workflow.mode)
      sessionId = created.id
      setData((value) => value ? { ...value, sessions: [created, ...value.sessions] } : value)
      setActiveId(created.id)
    }
    await window.desktop.runWorkflow(workflow.id, sessionId!, input)
    setData((value) => value ? { ...value, workflows: value.workflows.map((item) => item.id === workflow.id ? { ...item, runCount: item.runCount + 1, lastRunAt: Date.now() } : item), sessions: value.sessions.map((session) => session.id === sessionId ? { ...session, mode: workflow.mode } : session) } : value)
    setActiveId(sessionId); setView('workbench'); notify(`工作流「${workflow.name}」已启动`)
  }

  const saveAsWorkflow = async (session: Session) => {
    if (!data) return
    const prompt = [...session.messages].reverse().find((message) => message.role === 'user')?.content
    if (!prompt) return
    try {
      const saved = await window.desktop.saveWorkflow({ name: `${session.title} · 复用`, description: '从成功任务沉淀的可复用工作流程', prompt, mode: session.mode, skills: data.skills.filter((skill) => skill.enabled).map((skill) => skill.id) })
      setData({ ...data, workflows: [...data.workflows, saved] })
      notify('已保存为可复用工作流')
    } catch (error) { notify(String(error), true) }
  }

  useEffect(() => {
    const views: View[] = ['workbench', 'workflows', 'schedules', 'skills', 'agents', 'connections', 'files', 'settings']
    const listener = (event: KeyboardEvent) => {
      if (!hasPrimaryModifier(event)) return
      if (event.key.toLowerCase() === 'n') { event.preventDefault(); void createSession() }
      if (event.key.toLowerCase() === 'k') { event.preventDefault(); setSettingsTab(null); setView('workbench'); setTimeout(() => window.dispatchEvent(new Event('focus-composer')), 0) }
      if (event.key === ',') { event.preventDefault(); setSettingsTab('basic') }
      // ⌘/Ctrl + 1–8：在主要页面之间快速跳转；设置以弹窗形式打开，便于随时返回。
      const index = Number(event.key)
      if (Number.isInteger(index) && index >= 1 && index <= views.length && !event.altKey && !event.shiftKey) {
        event.preventDefault()
        const target = views[index - 1]
        if (target === 'settings') setSettingsTab('basic')
        else { setSettingsTab(null); setView(target) }
      }
    }
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [createSession])

  const setCredentialExpiry = useCallback(async (reference: CredentialReference, expiresAt?: number) => {
    try {
      const states = await window.desktop.setCredentialExpiry(reference, expiresAt)
      setData((current) => current ? { ...current, credentials: states } : current)
    } catch (error) { notify(String(error), true) }
  }, [notify])
  const handleCredentialStates = useCallback((states: CredentialState[]) => {
    setData((current) => current ? { ...current, credentials: states } : current)
  }, [])
  useEffect(() => window.desktop.onCredentialEvent(handleCredentialStates), [handleCredentialStates])

  if (!data) return <div className="app-loading"><Logo />{loadError ? <div className="load-failure" role="alert"><CircleAlert size={22} /><strong>暂时无法打开 AI Mate</strong><p>{loadError}</p><button className="primary-button" onClick={() => void loadBootstrap()}><RotateCw size={15} />重新加载</button></div> : <><LoaderCircle className="spin" size={25} /><span>正在打开 AI Mate…</span></>}{toast && <p className="load-error">{toast.text}</p>}</div>

  const currentNav = [...navigation, ...resources].find((item) => item.id === view)
  const navItems = [...navigation, ...resources]
  const activeProvider = providers.find((p) => p.id === (data.activeProviderId || providers[0]?.id)) || providers[0]
  const activeModelLabel = activeProvider?.models.find((m) => m.id === (activeProvider.activeModelId || m.id))?.label || activeProvider?.activeModelId || '未配置模型'
  const invalidProviders = providers.filter((provider) => provider.keyInvalid)
  const expiredCredentials = data.credentials.filter((credential) => credential.status === 'expired')
  const showCredentialNotice = !credentialNoticeDismissed && (invalidProviders.length > 0 || expiredCredentials.length > 0)
  const credentialTarget: SettingsTab = invalidProviders.length
    ? 'providers'
    : expiredCredentials.some((credential) => credential.kind === 'email') ? 'basic' : 'connections'

  return <div className={`app-shell ui-font-${data.settings.uiFontSize} ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
    <div className="titlebar"><span>{currentNav?.name || (view === 'settings' ? '设置' : '')}</span><div>AI Mate</div></div>
    <aside className="app-sidebar">
      <button className="sidebar-brand" title={sidebarCollapsed ? '展开左侧栏' : '折叠左侧栏'} aria-label={sidebarCollapsed ? '展开左侧栏' : '折叠左侧栏'} aria-expanded={!sidebarCollapsed} onClick={() => setSidebarCollapsed((current) => !current)}>
        <Logo compact={sidebarCollapsed} />{sidebarCollapsed ? <PanelLeftOpen className="sidebar-collapse-icon" size={15} /> : <PanelLeftClose className="sidebar-collapse-icon" size={15} />}
      </button>
      <button className="new-task-button" title={`新建任务 ${modKeyLabel()} N`} aria-label="新建任务" onClick={() => void createSession()}><Plus size={17} /><span>新建任务</span><kbd>{modKeyLabel()} N</kbd></button>
      <nav className="main-nav" aria-label="主导航">
        <span className="nav-section-label">工作空间</span>
        {navigation.map((item) => <NavButton key={item.id} item={item} shortcut={navItems.findIndex((entry) => entry.id === item.id) + 1} active={view === item.id} onClick={() => setView(item.id)} />)}
        <span className="nav-section-label second">能力与资源</span>
        {resources.map((item) => <NavButton key={item.id} item={item} shortcut={navItems.findIndex((entry) => entry.id === item.id) + 1} active={view === item.id} onClick={() => setView(item.id)} />)}
      </nav>
      <div className="sidebar-bottom">
        <button className={`provider-status-link ${!hasProvider ? 'needs-attention' : ''}`} title="管理模型服务" onClick={() => setSettingsTab('providers')}>
          <span className="provider-entry-icon"><Bot size={15} /></span>
          <span className="provider-entry-copy">
            <span className="settings-label">{hasProvider ? `${activeProvider?.name} · ${activeModelLabel}` : '配置模型服务'}</span>
            <small>{hasProvider ? '点击管理或切换' : '添加百炼 / 腾讯云 / Kimi / 智谱 / Ollama'}</small>
          </span>
          {hasProvider && <span className="status-dot pulse" />}
        </button>
        <div className="sidebar-system-actions">
          <button className={`settings-link ${settingsTab ? 'active' : ''}`} title={`偏好设置 ${modKeyLabel()},`} aria-label="偏好设置" onClick={() => setSettingsTab('basic')}><Settings2 size={16} /><span className="settings-label">偏好设置</span></button>
        </div>
        <div className="privacy-status"><ShieldCheck size={12} /><span>本地数据 · 安全可控</span><span className="version">v{data.version}</span></div>
      </div>
    </aside>
    <div className="app-main">
      {showCredentialNotice && <div className="app-credential-notice" role="alert">
        <ShieldAlert size={17} />
        <div>
          <strong>{invalidProviders.length > 0 ? `${invalidProviders.length} 个模型 API Key 已失效` : `${expiredCredentials.length} 个应用凭证已过期或失效`}</strong>
          <p>{invalidProviders.length > 0
            ? `常见于未签名预览版更新后签名变化，或${keyStoreName()}变化。已保存的密文无法解密，请重新填写 API Key；会话和文件不受影响。`
            : '重新配置后即可继续使用，已保存的会话和文件不受影响。'}</p>
        </div>
        <button className="secondary-button small" onClick={() => setSettingsTab(credentialTarget)}>去处理</button>
        <button className="icon-button" aria-label="关闭凭证提示" title="关闭提示" onClick={() => setCredentialNoticeDismissed(true)}><X size={15} /></button>
      </div>}
      {view === 'workbench' && <Workbench sessions={data.sessions} activeId={activeId} agents={data.agents} skills={data.skills} providers={providers} currentModel={currentModel} onModelChange={changeModel} onOpenModelSettings={() => setSettingsTab('providers')} activities={activities} subtasks={subtasks} onSelect={(id) => void selectSession(id)} onCreate={createSession} onDelete={deleteSession} onUpdate={updateSession} onSend={sendMessage} onRegenerate={regenerateMessage} debugLogging={data.settings.debugLogging} onOpenWorkspace={(p) => { setFileLocation(p); setView('files') }} onSaveWorkflow={saveAsWorkflow} notify={notify} pendingSends={activeId ? pendingSends[activeId] || [] : []} onRemovePending={(itemId) => { if (activeId) removePending(activeId, itemId) }} onFlushPending={() => { if (activeId) flushPending(activeId) }} />}
      {view === 'meetings' && <MeetingsPage notify={notify} onOpenAsrSettings={() => setSettingsTab('asr')} />}
      {view === 'videos' && <VideosPage notify={notify} onOpenVideoSettings={() => setSettingsTab('video')} />}
      {view === 'workflows' && <WorkflowsPage workflows={data.workflows} skills={data.skills} onChange={(workflows) => setData({ ...data, workflows })} onRun={runWorkflow} notify={notify} />}
      {view === 'schedules' && <SchedulesPage defaultWorkspace={data.defaultWorkspace} settings={data.settings} onConfigureNotifications={configureNotifications} notify={notify} />}
      {view === 'skills' && <SkillsPage skills={data.skills} onChange={(skills) => setData({ ...data, skills })} notify={notify} />}
      {view === 'agents' && <AgentsPage agents={data.agents} settings={data.settings} onSave={saveSettings} />}
      {view === 'connections' && <ConnectionsPage servers={data.mcpServers} credentials={data.credentials} onExpiryChange={setCredentialExpiry} onChange={(mcpServers) => setData({ ...data, mcpServers })} notify={notify} />}
      {view === 'files' && <FilesPage roots={data.settings.workspaceRoots} defaultWorkspace={data.defaultWorkspace} requestedDirectory={fileLocation} onAddRoot={async (root) => { if (!data.settings.workspaceRoots.includes(root)) await saveSettings({ ...data.settings, workspaceRoots: [...data.settings.workspaceRoots, root] }) }} notify={notify} />}
    </div>
    {settingsTab && <Modal title="偏好设置" subtitle="管理模型服务、通知、文件权限与个性化选项。" wide className="configuration-modal" onClose={() => setSettingsTab(null)}><SettingsPage key={settingsTab} embedded initialTab={settingsTab} settings={data.settings} version={data.version} mcpServers={data.mcpServers} onMcpChange={(mcpServers) => setData({ ...data, mcpServers })} credentials={data.credentials} onExpiryChange={setCredentialExpiry} onProvidersChange={handleProvidersChange} onSave={saveSettings} onExportAudit={async () => { const target = await window.desktop.exportAudit(); if (target) notify(`审计日志已导出到 ${target}`) }} notify={notify} /></Modal>}
    {permissionRequest && <PermissionDialog request={permissionRequest} onRespond={(decision) => void respondPermission(decision)} />}
    {showOnboarding && <Modal title="" wide className="provider-onboarding-modal" onClose={() => setShowOnboarding(false)}>
      <div className="provider-onboarding">
        <div className="onboarding-hero">
          <div className="onboarding-hero-icon"><Sparkles size={28} /></div>
          <h2>配置你的第一个模型服务</h2>
          <p>选择云端大模型或本地 Ollama，API Key 经系统密钥箱加密、仅保存在本机。配置后无需登录、无需后台，即可独立运行。</p>
        </div>
        <div className="onboarding-trust">
          <span><ShieldCheck size={14} /> 密钥本地加密</span>
          <span><CheckCircle2 size={14} /> 无登录 / 无后台依赖</span>
          <span><Bot size={14} /> 支持百炼 · 火山 · DeepSeek · 腾讯云 · Kimi · 智谱 · MiniMax · 千帆 · 华为云 · 小米 · Ollama</span>
        </div>
        <ProviderPanel notify={notify} onChanged={(list) => handleProvidersChange(list)} />
        <div className="onboarding-footer">
          <button className="secondary-button" onClick={() => setShowOnboarding(false)}>稍后配置</button>
        </div>
      </div>
    </Modal>}
    {toast && <div className={`toast ${toast.error ? 'error' : ''}`} role={toast.error ? 'alert' : 'status'} aria-live={toast.error ? 'assertive' : 'polite'} aria-atomic="true">{toast.error ? <CircleAlert size={18} /> : <CheckCircle2 size={18} />}<span>{toast.text}</span>{toast.settingsTab && <button className="toast-config" onClick={() => { setSettingsTab(toast.settingsTab!); setToast(null) }}>去配置</button>}<button aria-label="关闭通知" onClick={() => setToast(null)}><X size={15} /></button></div>}
  </div>
}

function NavButton({ item, active, shortcut, onClick }: { item: { id: View; name: string; icon: typeof Bot }; active: boolean; shortcut?: number; onClick: () => void }) {
  const Icon = item.icon
  const label = shortcut ? `${item.name}（${modKeyLabel()} ${shortcut}）` : item.name
  return <button className={`nav-button ${active ? 'active' : ''}`} data-view={item.id} title={label} aria-label={label} onClick={onClick}><Icon size={17} /><span>{item.name}</span>{active && <span className="nav-active-dot" />}</button>
}
function cleanError(value: string): string { return value.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '').replace(/^Error: /, '') }
function errorDuration(text: string): number { return text.length > 120 ? 10000 : 5000 }
