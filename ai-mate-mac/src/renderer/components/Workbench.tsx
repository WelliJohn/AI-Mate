/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useEffect, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { ArrowDown, BarChart3, Bot, BookmarkPlus, Bug, Check, ChevronDown, CircleAlert, Clock3, Copy, Download, FileSpreadsheet, FileText, FolderOpen, LoaderCircle, Paperclip, Pencil, Plus, Presentation, RefreshCw, Search, ShieldAlert, Sparkles, SquareArrowOutUpRight, Trash2, Users, Volume2, VolumeX, X, Zap } from 'lucide-react'
import type { TemplateOutput } from '@shared/templates'
import { templatesForMode, templatePrompt } from '@shared/templates'
import type { Activity, AgentDefinition, AgentMode, Attachment, ExecutionMode, Message, PendingMessage, ProviderProfile, Session, SkillDefinition, Subtask } from '@shared/types'
import { EXECUTION_MODE_PROFILES } from '@shared/data'
import { AgentAvatar } from './ui'
import { MessageContent } from './MessageContent'
import TaskSteps from './TaskSteps'
import Composer from './Composer'
import { useConfirm } from './ConfirmDialog'
import { searchSessions } from '../session-search'
import { fileManagerName } from '@shared/platform'

interface Props {
  sessions: Session[]
  activeId: string | null
  agents: AgentDefinition[]
  activities: Record<string, Activity[]>
  subtasks: Record<string, Subtask[]>
  onSelect: (id: string) => void
  onCreate: (mode?: AgentMode) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onUpdate: (id: string, patch: Partial<Pick<Session, 'title' | 'mode' | 'executionMode' | 'permissionMode' | 'workspace'>>) => Promise<void>
  onSend: (id: string, input: string, attachments: Attachment[], skillIds?: string[]) => Promise<void>
  pendingSends: PendingMessage[]
  onRemovePending: (itemId: string) => void
  onFlushPending: () => void
  skills: SkillDefinition[]
  onRegenerate: (id: string, messageId: string) => Promise<void>
  onOpenWorkspace: (path: string) => void
  onSaveWorkflow: (session: Session) => Promise<void>
  notify: (message: string, error?: boolean) => void
  debugLogging: boolean
  providers: ProviderProfile[]
  currentModel: string
  onModelChange: (providerId: string, modelId: string) => Promise<void>
  onOpenModelSettings: () => void
}

const modes: Array<{ id: AgentMode; name: string; description: string; icon: typeof Bot }> = [
  { id: 'agent', name: '智能办公', description: '由一个 AI 助手完成日常问答与办公任务', icon: Zap },
  { id: 'team', name: '团队协作', description: '由多位 AI 专家共同完成复杂任务', icon: Users },
]
const modeIcons: Record<TemplateOutput, typeof Bot> = { chat: Sparkles, docx: FileText, pdf: FileText, pptx: Presentation, xlsx: BarChart3 }
const outputLabels: Record<TemplateOutput, string> = { chat: '文字回答', docx: 'Word', pdf: 'PDF', pptx: 'PPT', xlsx: 'Excel' }

export default function Workbench({ sessions, activeId, agents, activities, subtasks, onSelect, onCreate, onDelete, onUpdate, onSend, pendingSends, onRemovePending, onFlushPending, onRegenerate, onOpenWorkspace, onSaveWorkflow, notify, debugLogging, skills, providers, currentModel, onModelChange, onOpenModelSettings }: Props) {
  const active = sessions.find((session) => session.id === activeId) || null
  const messagesRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const [showJump, setShowJump] = useState(false)
  const [dragging, setDragging] = useState(false)
  const dragDepth = useRef(0)
  const [query, setQuery] = useState('')
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const renameCancelled = useRef(false)
  const confirm = useConfirm()
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null)
  const running = active?.status === 'running' || active?.status === 'planning'
  const results = searchSessions(sessions, query)
  const allActivities = active ? (activities[active.id] !== undefined ? activities[active.id] : active.activityLog || []) : []
  const debugLogs = active ? [...new Map([...(active.activityLog || []), ...(activities[active.id] || [])].map((activity) => [activity.id, activity])).values()].sort((a, b) => a.createdAt - b.createdAt) : []
  const latestRunId = allActivities.at(-1)?.runId
  const currentActivities = latestRunId ? allActivities.filter((activity) => activity.runId === latestRunId) : allActivities
  const currentSubtasks = active ? (subtasks[active.id] !== undefined ? subtasks[active.id] : active.subtasks || []) : []
  const currentActivity = currentActivities.at(-1)
  const streamingMessage = active?.messages.at(-1)
  const answering = running && streamingMessage?.status === 'streaming' && streamingMessage.streamPhase === 'answer'
  const currentStepLabel = answering
    ? '正在生成最终结果…'
    : currentActivity?.status === 'running'
      ? activityDisplayName(currentActivity)
      : currentActivity
        ? '正在整理结果并继续执行'
        : '正在启动任务'
  const turns = active ? buildTurns(active.messages) : []
  const latestContentLength = (active?.messages.at(-1)?.content.length || 0) + (active?.messages.at(-1)?.reasoning?.length || 0)
  // 记录当前会话最后一条用户消息，用于在“每次发送消息”时强制滚动到最新点
  const lastUserMessageId = active?.messages.filter((message) => message.role === 'user').at(-1)?.id
  const lastUserMessageRef = useRef<string | undefined>(undefined)
  useEffect(() => {
    stickToBottom.current = true
    lastUserMessageRef.current = undefined
    setShowJump(false)
    setRenaming(false)
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    utteranceRef.current = null
    setSpeakingMessageId(null)
  }, [activeId])
  useEffect(() => () => {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
  }, [])
  // 每次发送新消息（含重新生成）时，无论用户之前是否上滑查看历史，都回到最新点
  useEffect(() => {
    if (!lastUserMessageId || lastUserMessageRef.current === lastUserMessageId) return
    lastUserMessageRef.current = lastUserMessageId
    stickToBottom.current = true
    setShowJump(false)
    requestAnimationFrame(() => messagesRef.current?.scrollTo({ top: messagesRef.current.scrollHeight, behavior: 'smooth' }))
  }, [lastUserMessageId])
  useEffect(() => {
    if (!active?.messages.length) {
      messagesRef.current?.scrollTo({ top: 0, behavior: 'auto' })
      return
    }
    if (stickToBottom.current) messagesRef.current?.scrollTo({ top: messagesRef.current.scrollHeight, behavior: running ? 'auto' : 'smooth' })
  }, [latestContentLength, currentActivities.length, activeId, active?.messages.length, running])
  const handleMessagesScroll = () => {
    const element = messagesRef.current
    if (!element) return
    const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 80
    stickToBottom.current = atBottom
    setShowJump(!atBottom)
  }
  const jumpToLatest = () => {
    stickToBottom.current = true
    setShowJump(false)
    messagesRef.current?.scrollTo({ top: messagesRef.current.scrollHeight, behavior: 'smooth' })
  }
  const changeWorkspace = async () => {
    if (!active) return
    const directory = await window.desktop.chooseDirectory()
    if (directory) await onUpdate(active.id, { workspace: directory })
  }
  const startRename = () => {
    if (!active) return
    renameCancelled.current = false
    setTitleDraft(active.title)
    setRenaming(true)
  }
  const cancelRename = () => {
    renameCancelled.current = true
    setRenaming(false)
  }
  const commitRename = async () => {
    if (!active) return
    if (renameCancelled.current) { renameCancelled.current = false; return }
    setRenaming(false)
    const next = titleDraft.trim()
    if (!next || next === active.title) return
    await onUpdate(active.id, { title: next })
  }
  const exportConversation = async () => {
    if (!active) return
    try {
      const target = await window.desktop.exportSession(active.id)
      if (target) notify(`对话已导出到 ${target}`)
    } catch (error) { notify(String(error), true) }
  }
  const requestDelete = async (session: Session) => {
    const ok = await confirm({
      title: '删除这条任务记录？',
      message: `「${session.title}」的对话记录将从本机删除。`,
      detail: '工作区中已经生成的文件不会被删除，此操作不可撤销。',
      confirmLabel: '删除记录',
      danger: true,
    })
    if (ok) await onDelete(session.id)
  }
  const dropFiles = async (event: DragEvent) => {
    event.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    if (!active) return
    const targetId = active.id
    try {
      const paths = Array.from(event.dataTransfer.files).slice(0, 10).flatMap((file) => {
        try { return [window.desktop.getDroppedFilePath(file)] }
        catch { return [] }
      }).filter(Boolean)
      if (!paths.length) { notify('请拖入文件，文件夹暂不支持直接拖放', true); return }
      const imported = await window.desktop.importFiles(targetId, paths)
      window.dispatchEvent(new CustomEvent('composer-attachments', { detail: { sessionId: targetId, attachments: imported } }))
      if (imported.length) notify(`已添加 ${imported.length} 个文件到当前对话`)
      else notify('没有可上传的文件', true)
    } catch (error) { notify(String(error), true) }
  }
  const speak = (message: Message) => {
    if (!('speechSynthesis' in window)) { notify('当前系统不支持语音朗读', true); return }
    if (speakingMessageId === message.id) {
      window.speechSynthesis.cancel()
      utteranceRef.current = null
      setSpeakingMessageId(null)
      return
    }
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(readableText(message.content))
    utterance.lang = /[\u4e00-\u9fff]/.test(message.content) ? 'zh-CN' : 'en-US'
    utterance.onend = () => { utteranceRef.current = null; setSpeakingMessageId(null) }
    utterance.onerror = () => { utteranceRef.current = null; setSpeakingMessageId(null) }
    utteranceRef.current = utterance
    setSpeakingMessageId(message.id)
    window.speechSynthesis.speak(utterance)
  }
  const fullAccess = active?.permissionMode === 'full'
  const togglePermissionMode = async () => {
    if (!active || running) return
    if (!fullAccess) {
      const ok = await confirm({
        title: '开启完全访问模式？',
        message: 'Agent 将直接执行越权和高风险操作，不再逐项询问，可能造成文件泄露、修改或删除。',
        detail: '密钥、证书和凭证类敏感资源仍会默认拒绝。仅建议在可信任务中临时使用。',
        confirmLabel: '开启完全访问',
        danger: true,
      })
      if (!ok) return
    }
    await onUpdate(active.id, { permissionMode: fullAccess ? 'ask' : 'full' })
  }
  const hasDraggedFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files')
  return <div className="workbench">
    <aside className="session-panel"><div className="session-panel-heading"><span>我的任务</span><button className="icon-button" aria-label="新建任务" title="新建任务" onClick={() => void onCreate()}><Plus size={17} /></button></div><div className="session-search"><Search size={14} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索标题或对话内容" aria-label="搜索任务" />{query && <button className="session-search-clear" aria-label="清除搜索" title="清除搜索" onClick={() => setQuery('')}><X size={12} /></button>}</div><div className="session-list">{results.length === 0 && <div className="session-empty"><Search size={20} /><strong>{query ? '没有找到相关任务' : '还没有办公任务'}</strong><span>{query ? '试试搜索对话中出现过的关键词' : '点击上方 +，开始第一项任务'}</span></div>}{results.map(({ session, snippet }) => <div key={session.id} className={`session-item ${activeId === session.id ? 'active' : ''}`}><button className="session-open" title={session.title} aria-current={activeId === session.id ? 'true' : undefined} onClick={() => onSelect(session.id)}><div className="session-item-top"><span className={`session-mode mode-${session.mode}`}>{modes.find((mode) => mode.id === session.mode)?.name}</span><time>{formatTime(session.updatedAt)}</time></div><strong>{session.title}</strong>{snippet && <small className="session-match" title={snippet}>{snippet}</small>}<div className="session-item-bottom"><span className={`run-state state-${session.status}`}>{session.status === 'running' || session.status === 'planning' ? <LoaderCircle className="spin" size={11} /> : session.status === 'completed' ? <Check size={11} /> : <Clock3 size={11} />}{statusName(session.status)}</span></div></button>{activeId === session.id && <div className="session-item-actions"><button className="session-delete" aria-label={`删除任务 ${session.title}`} title="删除这条任务记录" onClick={() => void requestDelete(session)}><Trash2 size={13} /></button></div>}</div>)}</div><div className="local-data-note"><span className="status-dot" /><div>工作文件保存在本机<small>仅在你授权的目录中处理</small></div></div></aside>
    {active ? <><main className="chat-panel" onDragEnter={(event) => { if (hasDraggedFiles(event)) { event.preventDefault(); dragDepth.current += 1; setDragging(true) } }} onDragOver={(event) => { if (hasDraggedFiles(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' } }} onDragLeave={(event) => { if (hasDraggedFiles(event)) { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false) } }} onDrop={(event) => void dropFiles(event)}>{dragging && <div className="chat-drop-overlay"><FolderOpen size={30} /><strong>松开鼠标，将文件添加到当前对话</strong><span>单个文件最大 25MB，最多 10 个文件</span></div>}<header className="chat-header"><div className="chat-heading">{renaming ? <div className="chat-title-editor"><input autoFocus data-autofocus maxLength={100} value={titleDraft} aria-label="任务名称" onChange={(event) => setTitleDraft(event.target.value)} onBlur={() => void commitRename()} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } if (event.key === 'Escape') { event.preventDefault(); cancelRename() } }} /><button className="icon-button" title="保存名称" aria-label="保存名称" onMouseDown={(event) => event.preventDefault()} onClick={() => void commitRename()}><Check size={15} /></button><button className="icon-button" title="取消重命名" aria-label="取消重命名" onMouseDown={(event) => event.preventDefault()} onClick={cancelRename}><X size={15} /></button></div> : <h2 className="chat-title" title={`${active.title}（双击可重命名）`} onDoubleClick={startRename}>{active.title}</h2>}<div className="workspace-controls"><button className="workspace-button" title="在工作区文件中打开此目录" onClick={() => onOpenWorkspace(active.workspace)}><FolderOpen size={13} /><span>{active.workspace}</span></button><button className="workspace-edit" title="修改此对话的工作文件夹" onClick={() => void changeWorkspace()}><Pencil size={11} />修改<ChevronDown size={11} /></button></div></div><div className="chat-header-actions"><button className="icon-button" title="重命名任务" aria-label="重命名任务" onClick={startRename}><Pencil size={16} /></button><button className="icon-button" title={running ? '任务执行完成后可导出对话' : '导出对话为 Markdown'} aria-label="导出对话" disabled={Boolean(running) || !active.messages.length} onClick={() => void exportConversation()}><Download size={17} /></button><button className="icon-button" title="保存为工作流" aria-label="保存为工作流" disabled={!active.messages.some((message) => message.role === 'user')} onClick={() => void onSaveWorkflow(active)}><BookmarkPlus size={17} /></button></div></header><div className="mode-switcher">{modes.map((mode) => { const Icon = mode.icon; return <button key={mode.id} disabled={running} className={active.mode === mode.id ? 'active' : ''} onClick={() => void onUpdate(active.id, { mode: mode.id })} title={mode.description}><Icon size={14} />{mode.name}</button> })}</div>{fullAccess && <div className="full-access-notice"><ShieldAlert size={14} /><span>完全访问已开启，请谨慎授权可信任务；敏感资源仍默认拒绝。结束或切换会话后自动恢复默认询问模式。</span></div>}<div className="messages" ref={messagesRef} onScroll={handleMessagesScroll}>{active.messages.length === 0 ? <Welcome mode={active.mode} workspace={active.workspace} /> : <div className="message-list">{turns.map((turn, index) => <div className="conversation-turn" key={turn.user?.id || turn.responses[0]?.id || index}>{turn.user && <UserMessage message={turn.user} />}{(turn.responses.length > 0 || (index === turns.length - 1 && running)) && <ResponseGroup notify={notify} userMessageId={turn.user?.id} onRegenerate={(messageId) => onRegenerate(active.id, messageId)} speakingMessageId={speakingMessageId} onSpeak={speak} messages={turn.responses} agents={agents} activities={index === turns.length - 1 ? currentActivities : []} subtasks={index === turns.length - 1 ? currentSubtasks : []} startedAt={turn.user?.createdAt || turn.responses[0]?.createdAt || Date.now()} running={index === turns.length - 1 && Boolean(running)} onCopy={(content) => { void navigator.clipboard.writeText(content); notify('内容已复制') }} />}</div>)}</div>}</div>{running && <div className="live-step" role="status" aria-live="polite"><LoaderCircle size={14} className="spin" /><span>{currentStepLabel}</span></div>}<Composer skills={skills} providers={providers} currentModel={currentModel} onModelChange={onModelChange} onOpenModelSettings={onOpenModelSettings} executionMode={active.executionMode} permissionMode={fullAccess ? 'full' : 'ask'} onPermissionModeChange={() => void togglePermissionMode()} onExecutionModeChange={(executionMode) => void onUpdate(active.id, { executionMode })} sessionId={active.id} mode={active.mode} running={Boolean(running)} pending={pendingSends} onPendingRemove={onRemovePending} onPendingFlush={onFlushPending} onSend={onSend} notify={notify} />{showJump && <button className="jump-latest" onClick={jumpToLatest}><ArrowDown size={14} />回到最新</button>}</main>{debugLogging && <DebugPanel logs={debugLogs} />}</> : <main className="no-session"><div><span className="no-session-symbol"><Sparkles size={28} /></span><span className="welcome-kicker">AI MATE 智能办公</span><h2>开始你的下一个工作成果</h2><p>新建任务后，可以上传资料、选择场景，或直接描述你的目标。</p><button className="primary-button" onClick={() => void onCreate()}><Plus size={16} />新建任务</button></div></main>}
  </div>
}

function DebugPanel({ logs }: { logs: Activity[] }) {
  const listRef = useRef<HTMLDivElement>(null)
  const latest = logs.at(-1)
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [logs.length, latest?.status, latest?.detail])
  return <aside className="debug-panel"><header><span><Bug size={15} />调试日志</span><span>{logs.length} 条</span></header><div className="debug-log-list" ref={listRef}>{logs.length ? logs.map((log) => {
    const isError = log.status === 'failed' || /工具执行失败|命令退出码：[1-9]\d*|\bError\b|执行失败/.test(`${log.label}${log.detail || ''}`)
    return <article className={`debug-log ${isError ? 'error' : log.status}`} key={log.id}><div className="debug-log-meta"><span>{isError ? <CircleAlert size={11} /> : log.status === 'running' ? <LoaderCircle size={11} className="spin" /> : <Check size={11} />}{isError ? '错误' : log.status === 'running' ? '运行中' : '完成'}</span><time>{new Date(log.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time></div><strong>{log.label}</strong>{log.agentId && <small>{log.agentId} · {log.kind}</small>}{log.detail && <pre>{log.detail}</pre>}</article>
  }) : <div className="debug-log-empty"><Bug size={24} /><p>暂无调试日志</p><span>执行对话后，这里会显示相关日志。</span></div>}</div></aside>
}

function Welcome({ mode, workspace }: { mode: AgentMode; workspace?: string }) {
  const fillPrompt = (prompt: string, executionMode?: ExecutionMode) => window.dispatchEvent(new CustomEvent('composer-suggestion', { detail: { prompt, executionMode } }))
  const selectFiles = () => window.dispatchEvent(new CustomEvent('composer-select-files'))
  const templates = templatesForMode(mode)
  return <div className="welcome">
    <div className="welcome-heading">
      <h1>今天，从哪项工作开始？</h1>
      <p>{mode === 'team' ? '说清目标，AI 团队会共同推进复杂任务。也可以先从一个常用场景开始。' : '挑一个场景直接开始，或描述你的目标、上传工作资料。文档、分析、演示都可以从这里开始。'}</p>
    </div>
    <div className="suggestion-grid" aria-label="常用办公场景">
      {templates.map((template) => {
        const Icon = modeIcons[template.output]
        return <button className={`suggestion-card ${template.color}`} key={template.id} onClick={() => fillPrompt(templatePrompt(template, workspace), template.executionMode)} title={`点击填入任务后可直接发送；默认使用「${EXECUTION_MODE_PROFILES[template.executionMode].name}」模式`}>
          <span className={`suggestion-icon ${template.color}`}><Icon size={20} /></span>
          <span className="suggestion-copy">
            <small>{template.category}</small>
            <strong>{template.title}</strong>
            <span>{template.description}</span>
          </span>
          <span className={`suggestion-output ${template.color}`}><SquareArrowOutUpRight size={11} />{outputLabels[template.output]}</span>
        </button>
      })}
    </div>
    <div className="welcome-footer">
      <span><Check size={13} />支持 Word、Excel、PPT、PDF 和图片</span>
      <button className="welcome-upload" onClick={selectFiles}><Paperclip size={14} />先上传工作资料</button>
    </div>
  </div>
}

function UserMessage({ message }: { message: Message }) {
  const [copied, setCopied] = useState(false)
  const copyQuestion = async () => {
    try {
      await navigator.clipboard.writeText(message.content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch { setCopied(false) }
  }
  return <div className="message-row user"><div className="user-message"><p>{message.content}</p>{message.attachments?.length ? <div className="message-attachments">{message.attachments.map((attachment) => <button key={attachment.id} title={`在${fileManagerName()}中显示 ${attachment.path}`} onClick={() => void window.desktop.showInFolder(attachment.path)}><FileText size={12} /><span>{attachment.name}</span></button>)}</div> : null}<time>{new Date(message.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</time></div><button className="user-copy-button" type="button" title="复制这条提问" onClick={() => void copyQuestion()}>{copied ? <Check size={12} /> : <Copy size={12} />}{copied ? '已复制' : '复制'}</button></div>
}

function ResponseGroup({ messages, agents, activities, subtasks, startedAt, running, onCopy, notify, userMessageId, onRegenerate, speakingMessageId, onSpeak }: { messages: Message[]; agents: AgentDefinition[]; activities: Activity[]; subtasks: Subtask[]; startedAt: number; running: boolean; onCopy: (content: string) => void; notify: (message: string, error?: boolean) => void; userMessageId?: string; onRegenerate: (messageId: string) => Promise<void>; speakingMessageId: string | null; onSpeak: (message: Message) => void }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])
  const primary = [...messages].reverse().find((message) => message.role === 'assistant')
  const toolPhase = primary?.status === 'streaming' && primary.streamPhase !== 'answer'
  const content = primary?.content || ''
  const reasoning = messages.map((message) => message.reasoning).filter(Boolean).join('\n\n')
  const endedAt = primary?.createdAt || messages.at(-1)?.createdAt || now
  const elapsed = Math.max(0, ((running ? now : endedAt) - startedAt) / 1000)
  const openResult = async (filePath: string) => {
    try { await window.desktop.openPath(filePath) } catch (error) { notify(String(error), true) }
  }
  return <article className={`message-row assistant response-group ${primary?.status === 'failed' ? 'failed' : ''}`}><AgentAvatar /><div className="assistant-message"><header><strong>AI Mate</strong><span className="response-duration"><Clock3 size={11} />{running ? '已用时' : '用时'} {formatDuration(elapsed)}</span><time>{new Date(endedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</time></header><TaskSteps activities={activities} subtasks={subtasks} agents={agents} running={running} reasoning={reasoning} />{(content) && <MessageContent content={content} streaming={primary?.status === 'streaming'} toolPhase={toolPhase} />}{primary && content && !toolPhase && <div className="message-actions"><button title="复制回答" onClick={() => onCopy(content)}><Copy size={13} />复制</button><button title={speakingMessageId === primary.id ? '停止朗读' : '朗读回答'} disabled={running} onClick={() => onSpeak(primary)}>{speakingMessageId === primary.id ? <VolumeX size={13} /> : <Volume2 size={13} />}{speakingMessageId === primary.id ? '停止朗读' : '朗读'}</button><button title="基于原问题重新生成" disabled={running || !userMessageId} onClick={() => userMessageId && void onRegenerate(userMessageId)}><RefreshCw size={13} />重新生成</button></div>}{primary?.attachments?.length ? <section className="result-files"><strong><Check size={14} />结果文件（点击使用默认应用打开）</strong><div>{primary.attachments.map((file) => <button key={file.id} title={`使用系统默认应用打开 ${file.path}`} onClick={() => void openResult(file.path)}>{['xlsx', 'csv'].includes(file.extension.toLowerCase()) ? <FileSpreadsheet size={17} /> : <FileText size={17} />}<span>{file.name}<small>{file.extension.toUpperCase() || '文件'}</small></span><SquareArrowOutUpRight size={14} /></button>)}</div></section> : null}</div></article>
}

function buildTurns(messages: Message[]): Array<{ user: Message | null; responses: Message[] }> {
  const turns: Array<{ user: Message | null; responses: Message[] }> = []
  for (const message of messages) {
    if (message.role === 'user') turns.push({ user: message, responses: [] })
    else {
      if (!turns.length) turns.push({ user: null, responses: [] })
      turns.at(-1)!.responses.push(message)
    }
  }
  return turns
}

function activityDisplayName(activity: Activity): string {
  const labels: Record<string, string> = {
    list_files: '正在查看工作区文件',
    read_file: '正在读取文件',
    extract_document: '正在提取文档内容',
    parse_pdf: '正在解析 PDF',
    batch_read_files: '正在批量读取文件',
    batch_write_files: '正在批量写入文件',
    batch_extract_documents: '正在批量提取文档',
    ocr_document: '正在识别文档文字',
    write_file: '正在写入文件',
    search_files: '正在检索相关资料',
    create_document: '正在生成文档',
    edit_document: '正在编辑文档',
    merge_pdf: '正在合并 PDF',
    extract_pdf_pages: '正在提取 PDF 页面',
    python_run: '正在运行 Python',
    shell_exec: '正在执行命令',
    run_command: '正在执行命令',
  }
  if (activity.label.startsWith('mcp__')) return '正在调用扩展工具'
  if (activity.label === '正在核对信息完整性') return '正在核对信息完整性'
  if (activity.label === '模型返回为空，正在自动重试') return '正在重新生成回答'
  return labels[activity.label] || activity.label
}

function readableText(content: string): string {
  return content.replace(/```(?:[\w-]+)?\n?/g, '').replace(/\[([^\]]+)]\([^)]+\)/g, '$1').replace(/[#*_`>|]/g, '').trim()
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(1)} 秒`
  return `${Math.floor(seconds / 60)} 分 ${Math.round(seconds % 60)} 秒`
}

function statusName(status: Session['status']): string {
  return ({ idle: '待执行', planning: '规划中', running: '执行中', completed: '已完成', failed: '失败', cancelled: '已停止' })[status]
}

function formatTime(timestamp: number): string {
  const date = new Date(timestamp)
  return date.toDateString() === new Date().toDateString() ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : `${date.getMonth() + 1}/${date.getDate()}`
}
