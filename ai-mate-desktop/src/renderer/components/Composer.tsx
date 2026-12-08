/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { CircleStop, Clock3, FileText, LoaderCircle, Paperclip, Send, ShieldAlert, ShieldCheck, Sparkles, X, Zap } from 'lucide-react'
import type { AgentMode, Attachment, ExecutionMode, PendingMessage, PermissionMode, ProviderProfile, SkillDefinition } from '@shared/types'
import { EXECUTION_MODES, EXECUTION_MODE_PROFILES } from '@shared/data'
import ModelSwitcher from './ModelSwitcher'

const modeDescriptions: Record<AgentMode, string> = { chat: '你的 AI 办公助手', agent: '你的 AI 办公助手', team: 'AI 团队共同完成复杂任务' }
const executionModes = EXECUTION_MODES.map((id) => [id, EXECUTION_MODE_PROFILES[id]] as const)
interface ComposerState { draft: string; attachments: Attachment[]; skill: SkillDefinition | null }
const emptyState: ComposerState = { draft: '', attachments: [], skill: null }
const stateCache = new Map<string, ComposerState>()
const MAX_ATTACHMENTS = 10

interface AttachmentMerge {
  merged: Attachment[]
  accepted: Attachment[]
  duplicates: Attachment[]
  overflow: Attachment[]
}

/** 按文件路径判重合并：同一文件不再重复添加，并区分重复与超出上限两种情况以便提示。 */
function mergeAttachments(current: Attachment[], incoming: Attachment[]): AttachmentMerge {
  const knownPaths = new Set(current.map((item) => item.path))
  const duplicates: Attachment[] = []
  const fresh: Attachment[] = []
  for (const item of incoming) {
    if (knownPaths.has(item.path)) {
      duplicates.push(item)
    } else {
      knownPaths.add(item.path)
      fresh.push(item)
    }
  }
  const room = Math.max(0, MAX_ATTACHMENTS - current.length)
  const accepted = fresh.slice(0, room)
  return {
    merged: [...current, ...accepted],
    accepted,
    duplicates,
    overflow: fresh.slice(accepted.length),
  }
}

function formatNames(items: Attachment[], limit = 3): string {
  const names = items.slice(0, limit).map((item) => item.name)
  const rest = items.length - names.length
  return rest > 0 ? `${names.join('、')} 等 ${items.length} 个文件` : names.join('、')
}

export default function Composer({ sessionId, mode, executionMode, permissionMode, running, pending, onPendingRemove, onPendingFlush, providers, currentModel, onModelChange, onOpenModelSettings, onExecutionModeChange, onPermissionModeChange, onSend, notify, skills }: { sessionId: string; mode: AgentMode; executionMode: ExecutionMode; permissionMode: PermissionMode; running: boolean; pending: PendingMessage[]; onPendingRemove: (itemId: string) => void; onPendingFlush: () => void; providers: ProviderProfile[]; currentModel: string; onModelChange: (providerId: string, modelId: string) => Promise<void>; onOpenModelSettings: () => void; onExecutionModeChange: (mode: ExecutionMode) => void; onPermissionModeChange: () => void; onSend: (id: string, input: string, attachments: Attachment[], skillIds?: string[]) => Promise<void>; notify: (message: string, error?: boolean) => void; skills: SkillDefinition[] }) {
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
    const targetId = sessionId
    setUploading(true)
    try {
      const selected = await window.desktop.selectFiles(targetId)
      const before = stateCache.get(targetId)?.attachments ?? []
      const result = mergeAttachments(before, selected)
      if (result.accepted.length) {
        updateState(targetId, (current) => ({ ...current, attachments: mergeAttachments(current.attachments, selected).merged }))
      }
      if (result.duplicates.length) {
        notify(`「${formatNames(result.duplicates)}」已经在附件里，无需重复上传`, true)
      }
      if (result.overflow.length) {
        notify(`附件最多 ${MAX_ATTACHMENTS} 个，「${formatNames(result.overflow)}」未添加`, true)
      }
      if (result.accepted.length) {
        notify(`已添加 ${result.accepted.length} 个附件，可以补充要求后发送`)
      }
    } catch (error) { notify(String(error), true) }
    finally { setUploading(false) }
  }, [notify, sessionId, updateState])
  useEffect(() => {
    const listener = () => textareaRef.current?.focus()
    const suggestion = (event: Event) => {
      const detail = (event as CustomEvent<string | { prompt: string; executionMode?: ExecutionMode }>).detail
      const prompt = typeof detail === 'string' ? detail : detail.prompt
      const executionMode = typeof detail === 'string' ? undefined : detail.executionMode
      updateState(sessionId, (current) => ({ ...current, draft: prompt }))
      if (executionMode) onExecutionModeChange(executionMode)
      textareaRef.current?.focus()
    }
    const dropped = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId: string; attachments: Attachment[] }>).detail
      const before = stateCache.get(detail.sessionId)?.attachments ?? []
      const result = mergeAttachments(before, detail.attachments)
      if (result.accepted.length) {
        updateState(detail.sessionId, (current) => ({ ...current, attachments: mergeAttachments(current.attachments, detail.attachments).merged }))
      }
      if (result.duplicates.length) {
        notify(`「${formatNames(result.duplicates)}」已经在附件里，无需重复上传`, true)
      }
      if (result.overflow.length) {
        notify(`附件最多 ${MAX_ATTACHMENTS} 个，「${formatNames(result.overflow)}」未添加`, true)
      }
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
  }, [notify, selectFiles, sessionId, updateState, onExecutionModeChange])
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
    if ((!draft.trim() && !attachments.length) || sending || uploading) return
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
    {pending.length > 0 && <div className="pending-list" role="status" aria-live="polite">
      <div className="pending-list-head"><Clock3 size={12} /><span>待发送 {pending.length} 条{running ? ' · 当前任务完成后自动发送' : ' · 可立即发送'}</span>{!running && <button className="pending-flush" type="button" onClick={onPendingFlush}>立即发送</button>}</div>
      <div className="pending-items">
        {pending.map((item, index) => {
          const preview = item.input.trim() || (item.attachments.length ? `附件：${item.attachments[0].name}${item.attachments.length > 1 ? ` 等 ${item.attachments.length} 个文件` : ''}` : '（无文字内容）')
          return <div className="pending-item" key={item.id}>
            <span className="pending-order">{index + 1}</span>
            <span className="pending-preview" title={preview}>{preview}</span>
            {item.attachments.length > 0 && <span className="pending-files" title={`包含 ${item.attachments.length} 个附件`}><Paperclip size={10} />{item.attachments.length}</span>}
            <button className="pending-remove" type="button" title="从待发送列表移除" aria-label="从待发送列表移除" onClick={() => onPendingRemove(item.id)}><X size={11} /></button>
          </div>
        })}
      </div>
    </div>}
    {attachments.length > 0 && (
      <div className="attachment-list">
        {attachments.map((attachment) => (
          <div className="attachment-card" key={attachment.id} title={attachment.path}>
            <span className="attachment-card-icon"><FileText size={16} /></span>
            <span className="attachment-card-meta">
              <span className="attachment-card-name">{attachment.name}</span>
              <span className="attachment-card-size">{formatSize(attachment.size)}</span>
            </span>
            <button
              className="attachment-card-remove"
              aria-label={`移除 ${attachment.name}`}
              title={`移除附件 ${attachment.name}`}
              onClick={() => updateState(sessionId, (current) => ({ ...current, attachments: current.attachments.filter((item) => item.id !== attachment.id) }))}
            ><X size={11} /></button>
          </div>
        ))}
      </div>
    )}
    <div className="slash-anchor">
      {slash.open && slashMatches.length > 0 && <div className="slash-menu" role="listbox">{slashMatches.map((item, index) => <button key={item.id} role="option" aria-selected={index === slash.index} className={`slash-option ${index === slash.index ? 'active' : ''} ${item.enabled ? '' : 'disabled-skill'}`} onMouseEnter={() => setSlash((current) => ({ ...current, index }))} onMouseDown={(event) => { event.preventDefault(); chooseSkill(item) }}><span className="slash-cmd">/{item.id}</span><span className="slash-desc">{item.name} · {item.description}</span>{!item.enabled && <span className="slash-off-tag">未启用</span>}</button>)}</div>}
      <textarea ref={textareaRef} value={draft} onChange={(event) => handleDraftChange(event.target.value)} onKeyDown={handleKeyDown} placeholder={running ? '当前任务执行中，可继续输入，发送后会加入待发送列表并自动执行…' : mode === 'team' ? '描述复杂目标或上传资料，交给专业团队协作…' : '输入任务或上传文件，输入 / 可指定技能，Enter 发送…'} rows={3} />
    </div>
    <div className="execution-mode-row"><div className="execution-mode-picker" role="group" aria-label="执行模式">{executionModes.map(([id, profile]) => <button type="button" key={id} disabled={running} aria-pressed={executionMode === id} className={executionMode === id ? 'active' : ''} title={`${profile.name}：${profile.description}`} onClick={() => onExecutionModeChange(id)}><span className="execution-mode-name">{profile.name}</span></button>)}</div></div>
    <div className="composer-footer"><div><button className="attach-button" disabled={uploading} title="上传文件到当前工作区（单个最大 25MB）" onClick={() => void selectFiles()}>{uploading ? <LoaderCircle size={15} className="spin" /> : <Paperclip size={15} />}<span>{uploading ? '上传中' : '附件'}</span></button><button className={`composer-permission-button ${permissionMode === 'full' ? 'full-access' : ''}`} disabled={running} title={permissionMode === 'full' ? '完全访问已开启，点击恢复默认询问授权' : '默认询问授权；点击开启完全访问模式'} onClick={onPermissionModeChange}>{permissionMode === 'full' ? <ShieldAlert size={14} /> : <ShieldCheck size={14} />}<span>{permissionMode === 'full' ? '完全访问' : '询问授权'}</span></button><span className="composer-mode"><Sparkles size={13} />{modeDescriptions[mode]}</span></div><div className="composer-send-actions"><ModelSwitcher providers={providers} current={currentModel} running={running} onChange={onModelChange} onOpenSettings={() => { setSlash((current) => ({ ...current, open: false })); onOpenModelSettings() }} notify={notify} />{running && <button className="stop-button" onClick={() => void window.desktop.cancelRun(sessionId)}><CircleStop size={16} />停止</button>}<button className="send-button" aria-label={running ? '加入待发送列表' : '发送'} title={running ? '加入待发送列表，当前任务完成后自动发送' : '发送'} disabled={(!draft.trim() && !attachments.length) || sending || uploading} onClick={() => void send()}><Send size={17} /></button></div></div>
  </div><p className="composer-hint"><Zap size={12} />{running ? '当前任务执行中，Enter 会将内容加入待发送列表，完成后按顺序自动发送' : '支持文档、表格与图片 · Enter 发送，Shift + Enter 换行 · 输入 / 使用技能'}</p></div>
}

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}
