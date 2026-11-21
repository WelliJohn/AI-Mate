import { useCallback, useEffect, useRef, useState } from 'react'
import { Blocks, Bot, CalendarClock, CheckCircle2, CircleAlert, Cloud, FolderLock, LoaderCircle, LogOut, MessageSquareText, PanelLeftClose, PanelLeftOpen, Plus, RefreshCw, Settings2, ShieldCheck, Sparkles, Workflow, X } from 'lucide-react'
import type { Activity, AgentMode, AiMateCloudResult, AiMateModel, AppSettings, BootstrapData, CredentialReference, CredentialState, NotificationChannel, PermissionDecision, PermissionPromptRequest, RunEvent, Session, SkillHubUpdateInfo, Subtask, Workflow as WorkflowType } from '@shared/types'
import { Logo, Modal } from './components/ui'
import { mergeSessionMetadata } from '@shared/data'
import { AI_MATE_PROVIDER_NAME } from '@shared/providers'
import Workbench from './components/Workbench'
import WorkflowsPage from './pages/WorkflowsPage'
import SkillsPage from './pages/SkillsPage'
import CloudDocsPage from './pages/CloudDocsPage'
import AgentsPage from './pages/AgentsPage'
import ConnectionsPage from './pages/ConnectionsPage'
import FilesPage from './pages/FilesPage'
import SchedulesPage from './pages/SchedulesPage'
import SettingsPage, { type SettingsTab } from './pages/SettingsPage'
import PermissionDialog from './components/PermissionDialog'
import LoginPage from './pages/LoginPage'
import AccountCenter from './components/AccountCenter'
import UpdateNotifier from './components/UpdateNotifier'

type View = 'workbench' | 'workflows' | 'skills' | 'cloud' | 'agents' | 'connections' | 'files' | 'schedules' | 'settings'
const navigation = [
  { id: 'workbench' as const, name: '智能办公', icon: MessageSquareText },
  { id: 'workflows' as const, name: '工作流', icon: Workflow },
  { id: 'schedules' as const, name: '定时任务', icon: CalendarClock },
]
const resources = [
  { id: 'skills' as const, name: '技能中心', icon: Blocks },
  { id: 'cloud' as const, name: '云文档', icon: Cloud },
  { id: 'agents' as const, name: 'AI 团队', icon: Bot },
  { id: 'connections' as const, name: '应用连接', icon: Sparkles },
  { id: 'files' as const, name: '我的文件', icon: FolderLock },
]

export default function App() {
  const [data, setData] = useState<BootstrapData | null>(null)
  const [view, setView] = useState<View>('workbench')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => window.localStorage.getItem('sidebar-collapsed') === 'true')
  const [fileLocation, setFileLocation] = useState<string | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [activities, setActivities] = useState<Record<string, Activity[]>>({})
  const [subtasks, setSubtasks] = useState<Record<string, Subtask[]>>({})
  const [skillUpdates, setSkillUpdates] = useState<SkillHubUpdateInfo[]>([])
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null)
  const [toast, setToast] = useState<{ text: string; error: boolean; settingsTab?: SettingsTab } | null>(null)
  const [permissionRequest, setPermissionRequest] = useState<PermissionPromptRequest | null>(null)
  const initialized = useRef(false)
  const runIds = useRef<Record<string, string>>({})
  const credentialStatuses = useRef<Record<string, CredentialState['status']>>({})
  const notify = useCallback((text: string, error = false) => setToast({ text: cleanError(text), error }), [])
  const respondPermission = useCallback(async (decision: PermissionDecision) => {
    if (!permissionRequest) return
    const id = permissionRequest.id
    setPermissionRequest(null)
    try { await window.desktop.respondPermission(id, decision) }
    catch (error) { notify(String(error), true) }
  }, [permissionRequest, notify])
  const handleCredentialStates = useCallback((states: CredentialState[]) => {
    const expired = states.filter((item) => item.status === 'expired' && credentialStatuses.current[item.id] !== 'expired')
    credentialStatuses.current = Object.fromEntries(states.map((item) => [item.id, item.status]))
    setData((current) => current ? { ...current, credentials: states } : current)
    if (expired.length) {
      const first = expired[0]
      const names = expired.map((item) => item.name).join('、')
      setToast({
        text: first.kind === 'model' ? `${names} 登录状态已失效，请退出登录后重新登录` : `${names} 配置已过期或鉴权失效，请重新配置`,
        error: true,
        settingsTab: first.kind === 'model' ? undefined : first.kind === 'mcp' ? 'connections' : 'basic',
      })
    }
  }, [])
  const checkSkillUpdates = useCallback(async (manual = false) => {
    try {
      const result = await window.desktop.checkSkillHubUpdates()
      setSkillUpdates(result.updates)
      if (manual) notify(result.failed ? `检查完成：${result.updates.length} 项可更新，${result.failed} 项暂时无法检查` : result.updates.length ? `发现 ${result.updates.length} 项技能更新` : 'SkillHub 技能均已是最新版本')
      return result
    } catch (error) {
      if (manual) notify(String(error), true)
      return null
    }
  }, [notify])
  const setCredentialExpiry = useCallback(async (reference: CredentialReference, expiresAt?: number) => {
    try {
      const states = await window.desktop.setCredentialExpiry(reference, expiresAt)
      handleCredentialStates(states)
    } catch (error) { notify(String(error), true) }
  }, [handleCredentialStates, notify])
  useEffect(() => { if (toast) { const timer = setTimeout(() => setToast(null), errorDuration(toast.text)); return () => clearTimeout(timer) } }, [toast])
  useEffect(() => { window.localStorage.setItem('sidebar-collapsed', String(sidebarCollapsed)) }, [sidebarCollapsed])
  useEffect(() => {
    if (initialized.current) return
    initialized.current = true
    void window.desktop.getBootstrap().then(async (bootstrap) => {
      if (bootstrap.settings.cloud.loggedInAt && bootstrap.settings.provider.model && !bootstrap.sessions.length) {
        const created = await window.desktop.createSession('agent')
        bootstrap.sessions = [created]
      }
      setData(bootstrap)
      handleCredentialStates(bootstrap.credentials)
      setActiveId(bootstrap.sessions[0]?.id || null)
    }).catch((error) => notify(String(error), true))
  }, [handleCredentialStates, notify])
  const dataReady = data !== null
  useEffect(() => {
    if (!dataReady) return
    void checkSkillUpdates()
    const timer = window.setInterval(() => { void checkSkillUpdates() }, 24 * 60 * 60 * 1000)
    return () => window.clearInterval(timer)
  }, [dataReady, checkSkillUpdates])
  useEffect(() => window.desktop.onCredentialEvent(handleCredentialStates), [handleCredentialStates])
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
  }), [])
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
    if (!data.settings.cloud.loggedInAt || !data.settings.provider.model) { notify('请先登录并选择可用模型', true); return }
    try {
      await endSession(activeId)
      const created = await window.desktop.createSession(mode)
      setData((current) => current ? { ...current, sessions: [created, ...current.sessions] } : current)
      setActiveId(created.id); setView('workbench')
    } catch (error) { notify(String(error), true) }
  }, [activeId, data, endSession, notify])
  const deleteSession = async (id: string) => {
    if (!data) return
    try {
      await window.desktop.deleteSession(id)
      const remaining = data.sessions.filter((session) => session.id !== id)
      setData({ ...data, sessions: remaining })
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
  const saveSettings = useCallback(async (settings: AppSettings, apiKey?: string, emailPassword?: string) => {
    try {
      const saved = await window.desktop.saveSettings(settings, apiKey, emailPassword)
      setData((current) => current ? { ...current, settings: saved } : current)
      notify('设置已安全保存')
    } catch (error) { notify(String(error), true); throw error }
  }, [notify])
  const changeModel = useCallback(async (model: AiMateModel) => {
    if (!data) return
    const next = { ...data.settings, provider: { ...data.settings.provider, name: AI_MATE_PROVIDER_NAME, model: model.modelName, maxTokens: model.maxTokens } }
    try {
      const saved = await window.desktop.saveSettings(next)
      setData((current) => current ? { ...current, settings: saved } : current)
      notify(`已切换为 ${model.displayName || model.modelName}`)
    } catch (error) {
      notify(String(error), true)
      throw error
    }
  }, [data, notify])
  const syncModels = useCallback(async () => {
    try {
      const result = await window.desktop.syncAiMateModels()
      setData((current) => current ? { ...current, settings: result.settings } : current)
    } catch (error) {
      notify(String(error), true)
      throw error
    }
  }, [notify])
  const configureNotifications = useCallback((channel: NotificationChannel) => {
    const name = channel === 'email' ? '邮箱' : channel === 'dingtalk' ? '钉钉' : '飞书'
    setSettingsTab('basic')
    notify(`请在工作台的通知渠道中完成${name}连接测试，再返回定时任务选择`)
  }, [notify])
  const runWorkflow = async (workflow: WorkflowType, input?: string) => {
    if (!data) return
    if (!data.settings.cloud.loggedInAt || !data.settings.provider.model) { notify('请先登录并选择可用模型', true); return }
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
  const finishCloudLogin = async (result: AiMateCloudResult) => {
    let sessions = data?.sessions || []
    if (result.settings.provider.model && !sessions.length) sessions = [await window.desktop.createSession('agent')]
    setData((current) => current ? { ...current, settings: result.settings, sessions: current.sessions.length ? current.sessions : sessions } : current)
    setActiveId((current) => current || sessions[0]?.id || null)
    setView('workbench')
    if (result.newUser) notify(`注册成功，已赠送 ${result.giftCredits ?? 800} 积分试用${result.settings.provider.model ? '，开始你的第一个工作成果吧' : '；模型上架后即可开始办公'}`)
    else if (result.settings.provider.model) notify('登录成功，开始你的下一个工作成果吧')
    else notify('登录成功，可在账户中心查看积分或购买套餐；模型上架后刷新即可开始办公')
  }
  const logout = async () => {
    try {
      const settings = await window.desktop.logoutAiMate()
      setData((current) => current ? { ...current, settings } : current)
      setActiveId(null)
      setSettingsTab(null)
      setView('workbench')
      notify('已安全退出登录')
    } catch (error) { notify(String(error), true) }
  }
  const syncUnavailableModels = async () => {
    const result = await window.desktop.syncAiMateModels()
    await finishCloudLogin(result)
  }
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (!event.metaKey) return
      if (event.key.toLowerCase() === 'n') { event.preventDefault(); void createSession() }
      if (event.key.toLowerCase() === 'k') { event.preventDefault(); setView('workbench'); setTimeout(() => window.dispatchEvent(new Event('focus-composer')), 0) }
      if (event.key === ',') { event.preventDefault(); setSettingsTab('basic') }
    }
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [createSession])
  if (!data) return <div className="app-loading"><Logo /><LoaderCircle className="spin" size={25} /><span>正在打开 AI Mate…</span>{toast && <p className="load-error">{toast.text}</p>}</div>
  if (!data.settings.cloud.loggedInAt) return <LoginPage settings={data.settings} onLogin={finishCloudLogin} />
  if (!data.settings.provider.model || !data.settings.provider.hasApiKey) return <div className="app-loading model-unavailable"><Logo /><CircleAlert size={28} /><h2>暂时无法开始智能办公</h2><p>当前账号暂无可用模型。你可以查看积分或购买套餐，也可以刷新重试、联系管理员开通服务。</p><div className="settings-actions"><button className="primary-button" onClick={() => void syncUnavailableModels().catch((error) => notify(String(error), true))}><RefreshCw size={16} />刷新可用模型</button><AccountCenter settings={data.settings} standalone modelUnavailable /><button className="secondary-button" onClick={() => void logout()}><LogOut size={16} />退出登录</button></div>{toast && <p className="load-error">{toast.text}</p>}</div>
  const currentNav = [...navigation, ...resources].find((item) => item.id === view)
  const modelCredentialExpired = data.credentials.some((item) => item.id === 'model' && item.status === 'expired')
  return <div className={`app-shell ui-font-${data.settings.uiFontSize} ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
    <div className="titlebar"><span>{currentNav?.name || (view === 'settings' ? '设置' : '')}</span><div>AI Mate</div></div>
    <aside className="app-sidebar">
      <button className="sidebar-brand" title={sidebarCollapsed ? '展开左侧栏' : '折叠左侧栏'} aria-label={sidebarCollapsed ? '展开左侧栏' : '折叠左侧栏'} aria-expanded={!sidebarCollapsed} onClick={() => setSidebarCollapsed((current) => !current)}>
        <Logo compact={sidebarCollapsed} />{sidebarCollapsed ? <PanelLeftOpen className="sidebar-collapse-icon" size={15} /> : <PanelLeftClose className="sidebar-collapse-icon" size={15} />}
      </button>
      <button className="new-task-button" title="新建任务 ⌘ N" aria-label="新建任务" onClick={() => void createSession()}><Plus size={17} /><span>新建任务</span><kbd>⌘ N</kbd></button>
      <nav className="main-nav" aria-label="主导航">
        <span className="nav-section-label">工作空间</span>
        {navigation.map((item) => <NavButton key={item.id} item={item} active={view === item.id} onClick={() => setView(item.id)} />)}
        <span className="nav-section-label second">能力与资源</span>
        {resources.map((item) => <NavButton key={item.id} item={item} active={view === item.id} onClick={() => setView(item.id)} />)}
      </nav>
      <div className="sidebar-bottom">
        <AccountCenter settings={data.settings} collapsed={sidebarCollapsed} needsAttention={!data.settings.provider.hasApiKey || modelCredentialExpired} onLogout={() => void logout()} statusText={modelCredentialExpired ? '登录已失效，请重新登录' : data.settings.provider.hasApiKey ? `正在使用 ${data.settings.cloud.models?.find((model) => model.modelName === data.settings.provider.model)?.displayName || data.settings.provider.model}` : '暂无可用模型'} />
        <div className="sidebar-system-actions">
          <button className={`settings-link ${settingsTab ? 'active' : ''}`} title="偏好设置 ⌘ ," aria-label="偏好设置" onClick={() => setSettingsTab('basic')}><Settings2 size={16} /><span className="settings-label">偏好设置</span></button>
          <UpdateNotifier notify={notify} />
        </div>
        <div className="privacy-status"><ShieldCheck size={12} /><span>本地数据 · 安全可控</span><span className="version">v{data.version}</span></div>
      </div>
    </aside>
    <div className="app-main">{view === 'workbench' && <Workbench sessions={data.sessions} activeId={activeId} agents={data.agents} skills={data.skills} models={data.settings.cloud.models || []} currentModel={data.settings.provider.model} onModelChange={changeModel} onSyncModels={syncModels} activities={activities} subtasks={subtasks} onSelect={(id) => void selectSession(id)} onCreate={createSession} onDelete={deleteSession} onUpdate={updateSession} onSend={(id, input, attachments, skillIds) => window.desktop.sendMessage(id, input, attachments, skillIds)} onRegenerate={regenerateMessage} debugLogging={data.settings.debugLogging} onOpenWorkspace={(path) => { setFileLocation(path); setView('files') }} onSaveWorkflow={saveAsWorkflow} notify={notify} />}{view === 'workflows' && <WorkflowsPage workflows={data.workflows} skills={data.skills} onChange={(workflows) => setData({ ...data, workflows })} onRun={runWorkflow} notify={notify} />}{view === 'schedules' && <SchedulesPage defaultWorkspace={data.defaultWorkspace} settings={data.settings} onConfigureNotifications={configureNotifications} notify={notify} />}{view === 'skills' && <SkillsPage skills={data.skills} updates={skillUpdates} onUpdatesChange={setSkillUpdates} onCheckUpdates={checkSkillUpdates} onChange={(skills) => setData({ ...data, skills })} notify={notify} />}{view === 'cloud' && <CloudDocsPage notify={notify} />}{view === 'agents' && <AgentsPage agents={data.agents} settings={data.settings} onSave={saveSettings} />}{view === 'connections' && <ConnectionsPage servers={data.mcpServers} credentials={data.credentials} onExpiryChange={setCredentialExpiry} onChange={(mcpServers) => setData({ ...data, mcpServers })} notify={notify} />}{view === 'files' && <FilesPage roots={data.settings.workspaceRoots} defaultWorkspace={data.defaultWorkspace} requestedDirectory={fileLocation} onAddRoot={async (root) => { if (!data.settings.workspaceRoots.includes(root)) await saveSettings({ ...data.settings, workspaceRoots: [...data.settings.workspaceRoots, root] }) }} notify={notify} />}</div>
    {settingsTab && <Modal title="偏好设置" subtitle="管理消息通知、文件权限与个性化选项。" wide className="configuration-modal" onClose={() => setSettingsTab(null)}><SettingsPage key={settingsTab} embedded initialTab={settingsTab} settings={data.settings} version={data.version} mcpServers={data.mcpServers} onMcpChange={(mcpServers) => setData({ ...data, mcpServers })} credentials={data.credentials} onExpiryChange={setCredentialExpiry} onSave={saveSettings} onExportAudit={async () => { const target = await window.desktop.exportAudit(); if (target) notify(`审计日志已导出到 ${target}`) }} notify={notify} /></Modal>}
    {permissionRequest && <PermissionDialog request={permissionRequest} onRespond={(decision) => void respondPermission(decision)} />}
    {toast && <div className={`toast ${toast.error ? 'error' : ''}`}>{toast.error ? <CircleAlert size={18} /> : <CheckCircle2 size={18} />}<span>{toast.text}</span>{toast.settingsTab && <button className="toast-config" onClick={() => { setSettingsTab(toast.settingsTab!); setToast(null) }}>去配置</button>}<button aria-label="关闭通知" onClick={() => setToast(null)}><X size={15} /></button></div>}
  </div>
}

function NavButton({ item, active, onClick }: { item: { id: View; name: string; icon: typeof Bot }; active: boolean; onClick: () => void }) {
  const Icon = item.icon
  return <button className={`nav-button ${active ? 'active' : ''}`} title={item.name} aria-label={item.name} onClick={onClick}><Icon size={17} /><span>{item.name}</span>{active && <span className="nav-active-dot" />}</button>
}
function cleanError(value: string): string { return value.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '').replace(/^Error: /, '') }
function errorDuration(text: string): number { return text.length > 120 ? 10000 : 5000 }
