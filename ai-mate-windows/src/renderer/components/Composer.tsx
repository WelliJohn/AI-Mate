import { useCallback, useEffect, useRef, useState } from 'react'
import { CircleStop, FileText, LoaderCircle, Paperclip, Send, ShieldAlert, ShieldCheck, Sparkles, X, Zap } from 'lucide-react'
import type { AgentMode, AiMateModel, Attachment, ExecutionMode, PermissionMode, SkillDefinition } from '@shared/types'
import { EXECUTION_MODE_PROFILES } from '@shared/data'
import ModelSwitcher from './ModelSwitcher'

const modeDescriptions: Record<AgentMode, string> = { chat: '你的 AI 办公助手', agent: '你的 AI 办公助手', team: 'AI 团队共同完成复杂任务' }
const executionModes = Object.entries(EXECUTION_MODE_PROFILES) as Array<[ExecutionMode, (typeof EXECUTION_MODE_PROFILES)[ExecutionMode]]>
interface ComposerState { draft: string; attachments: Attachment[]; skill: SkillDefinition | null }
const emptyState: ComposerState = { draft: '', attachments: [], skill: null }
const stateCache = new Map<string, ComposerState>()

export default function Composer({ sessionId, mode, executionMode, permissionMode, running, models, currentModel, onModelChange, onSyncModels, onExecutionModeChange, onPermissionModeChange, onSend, notify, skills }: { sessionId: string; mode: AgentMode; executionMode: ExecutionMode; permissionMode: PermissionMode; running: boolean; models: AiMateModel[]; currentModel: string; onModelChange: (model: AiMateModel) => Promise<void>; onSyncModels: () => Promise<void>; onExecutionModeChange: (mode: ExecutionMode) => void; onPermissionModeChange: () => void; onSend: (id: string, input: string, attachments: Attachment[], skillIds?: string[]) => Promise<void>; notify: (message: string, error?: boolean) => void; skills: SkillDefinition[] }) {
  const [states, setStates] = useState<Record<string, ComposerState>>(() => Object.fromEntries(stateCache))
  const [sending, setSending] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [slash, setSlash] = useState<{ open: boolean; query: string; start: number; index: number }>({ open: false, query: '', start: 0, index: 0 })
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const { draft, attachments, skill } = states[sessionId] || emptyState
  const installedSkills = skills
  const slashMatches = slash.open ? installedSkills.filter((item) => `${item.name}${item.description}${item.id}`.toLowerCase().includes(slash.query.toLowerCase())).slice(0, 12) : []
  const updateState = useCallback((targetId: string, update: (current: ComposerState) => ComposerState) => {
    setStates((current) => {
      const next = update(current[targetId] || emptyState)
      stateCache.set(targetId, next)
      return { ...current, [targetId]: next }
    })
  }, [])
  const selectFiles = useCallback(async () => {
    if (running) return
    const targetId = sessionId
    setUploading(true)
    try {
      const selected = await window.desktop.selectFiles(targetId)
      updateState(targetId, (current) => ({ ...current, attachments: [...current.attachments, ...selected.filter((item) => !current.attachments.some((existing) => existing.path === item.path))].slice(0, 10) }))
      if (selected.length) notify(`已添加 ${selected.length} 个附件，可以补充要求后发送`)
    } catch (error) { notify(String(error), true) }
    finally { setUploading(false) }
  }, [notify, running, sessionId, updateState])
  useEffect(() => {
    const listener = () => textareaRef.current?.focus()
    const suggestion = (event: Event) => {
      updateState(sessionId, (current) => ({ ...current, draft: (event as CustomEvent<string>).detail }))
      textareaRef.current?.focus()
    }
    const dropped = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId: string; attachments: Attachment[] }>).detail
      updateState(detail.sessionId, (current) => ({ ...current, attachments: [...current.attachments, ...detail.attachments.filter((item) => !current.attachments.some((existing) => existing.path === item.path))].slice(0, 10) }))
    }
    const chooseFiles = () => { void selectFiles() }
    window.addEventListener('focus-composer', listener)
    window.addEventListener('composer-suggestion', suggestion)
    window.addEventListener('composer-attachments', dropped)
    window.addEventListener('composer-select-files', chooseFiles)
    return () => {
      window.removeEventListener('focus-composer', listener)
      window.removeEventListener('composer-suggestion', suggestion)
      window.removeEventListener('composer-attachments', dropped)
      window.removeEventListener('composer-select-files', chooseFiles)
    }
  }, [selectFiles, sessionId, updateState])
  const handleDraftChange = (value: string) => {
    const selectedId = value.match(/(?:^|\s)\/([a-z0-9][a-z0-9-_]{1,80})(?=\s|$)/i)?.[1]
    const selectedSkill = selectedId ? installedSkills.find((item) => item.id === selectedId) || null : null
    updateState(sessionId, (current) => ({ ...current, draft: value, skill: selectedSkill }))
    const caret = textareaRef.current?.selectionStart ?? value.length
    const before = value.slice(0, caret)
    const match = before.match(/(?:^|\s)\/([^\s]*)$/)
    if (match && match.index !== undefined) setSlash({ open: true, query: match[1], start: match.index + match[0].indexOf('/'), index: 0 })
    else setSlash((current) => ({ ...current, open: false }))
  }
  const chooseSkill = (target: SkillDefinition) => {
    const caret = textareaRef.current?.selectionStart ?? draft.length
    const prefix = draft.slice(0, slash.start)
    const remaining = draft.slice(caret).replace(/^\s+/, '')
    const nextDraft = `${prefix}/${target.id}${remaining ? ` ${remaining}` : ' '}`
    updateState(sessionId, (current) => ({ ...current, draft: nextDraft, skill: target }))
    setSlash({ open: false, query: '', start: 0, index: 0 })
    textareaRef.current?.focus()
    requestAnimationFrame(() => textareaRef.current?.setSelectionRange(nextDraft.length, nextDraft.length))
  }
  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (slash.open && slashMatches.length) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        setSlash((current) => ({ ...current, index: (current.index + (event.key === 'ArrowDown' ? 1 : slashMatches.length - 1)) % slashMatches.length }))
        return
      }
      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault()
        chooseSkill(slashMatches[slash.index] || slashMatches[0])
        return
      }
    }
    if (event.key === 'Escape' && slash.open) { setSlash((current) => ({ ...current, open: false })); return }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send() }
  }
  const send = async () => {
    if ((!draft.trim() && !attachments.length) || running || sending || uploading) return
    const targetId = sessionId
    const text = draft.trim()
    const files = attachments
    const selectedSkill = skill
    const skillIds = selectedSkill ? [selectedSkill.id] : undefined
    setSending(true)
    updateState(targetId, (current) => ({ ...current, draft: '', attachments: [], skill: null }))
    try { await onSend(targetId, text, files, skillIds) }
    catch (error) {
      updateState(targetId, (current) => ({ draft: current.draft || text, attachments: [...files, ...current.attachments.filter((item) => !files.some((file) => file.id === item.id))], skill: selectedSkill }))
      notify(String(error), true)
    }
    finally { setSending(false) }
  }
  return <div className="composer-wrap"><div className={`composer ${running ? 'is-running' : ''}`}>
    {attachments.length > 0 && <div className="attachment-list">{attachments.map((attachment) => <span className="attachment-chip" key={attachment.id} title={attachment.path}><FileText size={13} /><span>{attachment.name}<small>{formatSize(attachment.size)}</small></span><button aria-label={`移除 ${attachment.name}`} onClick={() => updateState(sessionId, (current) => ({ ...current, attachments: current.attachments.filter((item) => item.id !== attachment.id) }))}><X size={12} /></button></span>)}</div>}
    <div className="slash-anchor">
      {slash.open && slashMatches.length > 0 && <div className="slash-menu" role="listbox">{slashMatches.map((item, index) => <button key={item.id} role="option" aria-selected={index === slash.index} className={`slash-option ${index === slash.index ? 'active' : ''} ${item.enabled ? '' : 'disabled-skill'}`} onMouseEnter={() => setSlash((current) => ({ ...current, index }))} onMouseDown={(event) => { event.preventDefault(); chooseSkill(item) }}><span className="slash-cmd">/{item.id}</span><span className="slash-desc">{item.name} · {item.description}</span>{!item.enabled && <span className="slash-off-tag">未启用</span>}</button>)}</div>}
      <textarea ref={textareaRef} value={draft} onChange={(event) => handleDraftChange(event.target.value)} onKeyDown={handleKeyDown} placeholder={running ? '任务正在执行，可点击右侧按钮停止…' : mode === 'team' ? '描述复杂目标或上传资料，交给专业团队协作…' : '输入任务或上传文件，输入 / 可指定技能，Enter 发送…'} disabled={running} rows={3} />
    </div>
    <div className="execution-mode-row"><div className="execution-mode-picker" role="group" aria-label="执行模式">{executionModes.map(([id, profile]) => <button type="button" key={id} disabled={running} aria-pressed={executionMode === id} className={executionMode === id ? 'active' : ''} title={`${profile.name}：${profile.description}`} onClick={() => onExecutionModeChange(id)}>{profile.name}</button>)}</div><span className="execution-mode-description">{EXECUTION_MODE_PROFILES[executionMode].description}</span></div>
    <div className="composer-footer"><div><button className="attach-button" disabled={running || uploading} title="上传文件到当前工作区（单个最大 25MB）" onClick={() => void selectFiles()}>{uploading ? <LoaderCircle size={15} className="spin" /> : <Paperclip size={15} />}<span>{uploading ? '上传中' : '附件'}</span></button><button className={`composer-permission-button ${permissionMode === 'full' ? 'full-access' : ''}`} disabled={running} title={permissionMode === 'full' ? '完全访问已开启，点击恢复默认询问授权' : '默认询问授权；点击开启完全访问模式'} onClick={onPermissionModeChange}>{permissionMode === 'full' ? <ShieldAlert size={14} /> : <ShieldCheck size={14} />}<span>{permissionMode === 'full' ? '完全访问' : '询问授权'}</span></button><span className="composer-mode"><Sparkles size={13} />{modeDescriptions[mode]}</span></div><div className="composer-send-actions"><ModelSwitcher models={models} currentModel={currentModel} running={running} onChange={onModelChange} onSync={onSyncModels} onOpen={() => setSlash((current) => ({ ...current, open: false }))} />{running ? <button className="stop-button" onClick={() => void window.desktop.cancelRun(sessionId)}><CircleStop size={16} />停止</button> : <button className="send-button" aria-label="发送" disabled={(!draft.trim() && !attachments.length) || sending || uploading} onClick={() => void send()}><Send size={17} /></button>}</div></div>
  </div><p className="composer-hint"><Zap size={12} />支持文档、表格与图片 · Enter 发送，Shift + Enter 换行 · 输入 / 使用技能</p></div>
}

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}
