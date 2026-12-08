/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { AudioLines, Check, CircleAlert, Clock3, Download, FileText, LoaderCircle, Pencil, Play, RotateCcw, Save, Users, X } from 'lucide-react'
import type { MeetingDetail, MeetingMinutesPatch, MeetingSegment, MeetingStyle } from '@shared/types'
import { formatDurationSeconds, formatTimestamp, meetingAudioUrl, meetingProcessing, meetingStatusLabel, meetingStyleLabel, speakerTone } from '@shared/meeting'

interface Props {
  detail: MeetingDetail
  onRefresh: () => Promise<MeetingDetail | null>
  notify: (message: string, error?: boolean) => void
}

type Tab = 'transcript' | 'minutes'

export default function MeetingDetailPanel({ detail, onRefresh, notify }: Props) {
  const { meeting, segments, minutes } = detail
  const [tab, setTab] = useState<Tab>('transcript')
  const [style, setStyle] = useState<MeetingStyle>('formal')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<MeetingMinutesPatch | null>(null)
  const [saving, setSaving] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [activeSegment, setActiveSegment] = useState<number | null>(null)
  const [titleDraft, setTitleDraft] = useState(meeting.title)
  const [editingTitle, setEditingTitle] = useState(false)
  const audioRef = useRef<HTMLAudioElement>(null)
  const processing = meetingProcessing(meeting.taskStatus)
  const failed = meeting.taskStatus === 'failed' || meeting.taskStatus === 'asr_failed'
  const completed = meeting.taskStatus === 'completed'
  const transcriptPending = processing && segments.length === 0
  const currentMinutes = useMemo(() => minutes.find((item) => item.style === style) || null, [minutes, style])

  useEffect(() => { setTitleDraft(meeting.title) }, [meeting.title])

  const seekSegment = async (segment: MeetingSegment) => {
    const audio = audioRef.current
    if (!audio) return
    setActiveSegment(segment.segmentIndex)
    try {
      audio.currentTime = segment.startMs / 1000
      await audio.play()
    } catch (error) {
      notify(`音频回放失败：${String(error)}`, true)
    }
  }

  const handleTimeUpdate = () => {
    const audio = audioRef.current
    if (!audio || !segments.length) return
    const position = audio.currentTime * 1000
    const current = segments.find((segment) => position >= segment.startMs && position < segment.endMs)
    if (current && current.segmentIndex !== activeSegment) setActiveSegment(current.segmentIndex)
  }

  const startEdit = () => {
    if (!currentMinutes) return
    setDraft({
      summary: currentMinutes.summary,
      viewpoints: currentMinutes.viewpoints,
      decisions: currentMinutes.decisions,
      todos: currentMinutes.todos,
      openIssues: currentMinutes.openIssues,
    })
    setEditing(true)
  }

  const saveEdit = async () => {
    if (!draft || saving) return
    setSaving(true)
    try {
      await window.desktop.saveMeetingMinutes(meeting.id, style, draft)
      setEditing(false)
      setDraft(null)
      await onRefresh()
      notify('纪要已保存')
    } catch (error) {
      notify(String(error), true)
    } finally {
      setSaving(false)
    }
  }

  const exportMinutes = async () => {
    if (exporting) return
    setExporting(true)
    try {
      const target = await window.desktop.exportMeetingMinutes(meeting.id, style)
      if (target) notify(`纪要已导出到 ${target}`)
    } catch (error) {
      notify(String(error), true)
    } finally {
      setExporting(false)
    }
  }

  const retry = async () => {
    if (retrying) return
    setRetrying(true)
    try {
      await window.desktop.retryMeeting(meeting.id)
      await onRefresh()
      notify('已重新提交处理任务')
    } catch (error) {
      notify(String(error), true)
    } finally {
      setRetrying(false)
    }
  }

  const saveTitle = async () => {
    setEditingTitle(false)
    const title = titleDraft.trim()
    if (!title || title === meeting.title) { setTitleDraft(meeting.title); return }
    try {
      await window.desktop.renameMeeting(meeting.id, title)
      await onRefresh()
      notify('会议标题已更新')
    } catch (error) {
      notify(String(error), true)
      setTitleDraft(meeting.title)
    }
  }

  return <div className="meeting-detail">
    <header className="meeting-detail-header">
      <div className="meeting-detail-title">
        {editingTitle
          ? <input autoFocus value={titleDraft} maxLength={200}
            onChange={(event) => setTitleDraft(event.target.value)}
            onBlur={() => void saveTitle()}
            onKeyDown={(event) => { if (event.key === 'Enter') void saveTitle(); if (event.key === 'Escape') { setTitleDraft(meeting.title); setEditingTitle(false) } }} />
          : <h2 onDoubleClick={() => setEditingTitle(true)}>{meeting.title}</h2>}
        <button className="icon-button" title="重命名会议" aria-label="重命名会议" onClick={() => setEditingTitle(true)}><Pencil size={14} /></button>
      </div>
      <div className="meeting-detail-meta">
        <span className={`meeting-status-badge status-${meeting.taskStatus}`}>
          {processing && <LoaderCircle className="spin" size={12} />}
          {failed && <CircleAlert size={12} />}
          {completed && <Check size={12} />}
          {meetingStatusLabel(meeting.taskStatus)}
        </span>
        {meeting.durationSeconds > 0 && <span><Clock3 size={12} />{formatDurationSeconds(meeting.durationSeconds)}</span>}
        {meeting.speakerCount > 0 && <span><Users size={12} />{meeting.speakerCount} 位发言人</span>}
        {failed && <button className="secondary-button" disabled={retrying} onClick={() => void retry()}>
          {retrying ? <LoaderCircle className="spin" size={13} /> : <RotateCcw size={13} />}重试处理
        </button>}
      </div>
    </header>

    {failed && <div className="meeting-error-banner"><CircleAlert size={15} /><span>{meeting.errorMessage || '处理失败，请点击重试'}</span></div>}

    <div className="meeting-player">
      <AudioLines size={18} />
      <audio ref={audioRef} controls preload="metadata" src={meetingAudioUrl(meeting.id)} onTimeUpdate={handleTimeUpdate}>
        当前环境不支持音频播放
      </audio>
      {meeting.fileName && <span className="meeting-player-name" title={meeting.fileName}>{meeting.fileName}</span>}
    </div>

    {transcriptPending
      ? <div className="meeting-processing">
        <LoaderCircle className="spin" size={30} />
        <h3>{meetingStatusLabel(meeting.taskStatus)}</h3>
        <p>音频与转写在本机后台处理，期间可以切换其他页面，完成后自动更新。</p>
        <ol className="meeting-steps">
          <li className="active"><Check size={13} />音频转写（时间戳 + 发言人）</li>
          <li><Check size={13} />大模型提炼结构化纪要</li>
        </ol>
      </div>
      : <>
        {processing && <div className="meeting-notice">
          <LoaderCircle className="spin" size={13} />
          <span>转写文稿已生成，可先核对原文；会议纪要仍在后台生成，完成后自动更新。</span>
        </div>}
        <div className="meeting-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'transcript'} className={tab === 'transcript' ? 'active' : ''} onClick={() => setTab('transcript')}>
            <FileText size={14} />转写文稿{segments.length > 0 && <small>{segments.length} 段</small>}
          </button>
          <button role="tab" aria-selected={tab === 'minutes'} className={tab === 'minutes' ? 'active' : ''} onClick={() => setTab('minutes')}>
            <AudioLines size={14} />会议纪要{minutes.length > 0 && <small>{minutes.length} 版</small>}
          </button>
        </div>

        {tab === 'transcript' && <div className="meeting-transcript">
          {segments.length === 0
            ? <div className="meeting-empty-block"><FileText size={26} /><span>暂无转写文稿</span></div>
            : <>
              <p className="meeting-transcript-tip"><Play size={12} />点击任意一段文字，从对应时间点开始回放核对。</p>
              {segments.map((segment) => <button key={segment.id}
                className={`transcript-segment tone-${speakerTone(segment.speakerLabel)} ${activeSegment === segment.segmentIndex ? 'active' : ''}`}
                onClick={() => void seekSegment(segment)}
                title={`从 ${formatTimestamp(segment.startMs)} 开始回放`}>
                <span className="transcript-segment-meta">
                  <span className="transcript-speaker">{segment.speakerLabel}</span>
                  <time>{formatTimestamp(segment.startMs)}</time>
                  <Play size={12} className="transcript-play-icon" />
                </span>
                <span className="transcript-content">{segment.content}</span>
              </button>)}
            </>}
        </div>}

        {tab === 'minutes' && <div className="meeting-minutes">
          <div className="meeting-minutes-toolbar">
            <div className="meeting-style-switch" role="tablist" aria-label="纪要风格">
              {(['formal', 'concise'] as MeetingStyle[]).map((item) => <button key={item} role="tab"
                aria-selected={style === item} className={style === item ? 'active' : ''}
                disabled={editing}
                onClick={() => setStyle(item)}>{meetingStyleLabel(item)}</button>)}
            </div>
            <div className="meeting-minutes-actions">
              {editing
                ? <>
                  <button className="primary-button" disabled={saving} onClick={() => void saveEdit()}>
                    {saving ? <LoaderCircle className="spin" size={13} /> : <Save size={13} />}保存
                  </button>
                  <button className="ghost-button" disabled={saving} onClick={() => { setEditing(false); setDraft(null) }}><X size={13} />取消</button>
                </>
                : <>
                  <button className="secondary-button" disabled={!currentMinutes} onClick={startEdit}><Pencil size={13} />编辑</button>
                  <button className="secondary-button" disabled={!currentMinutes || exporting} onClick={() => void exportMinutes()}>
                    {exporting ? <LoaderCircle className="spin" size={13} /> : <Download size={13} />}导出文本
                  </button>
                </>}
            </div>
          </div>
          {!currentMinutes
            ? <div className="meeting-empty-block">
              {processing ? <LoaderCircle className="spin" size={26} /> : <AudioLines size={26} />}
              <span>{processing ? '会议纪要正在生成，完成后自动出现' : '该风格纪要尚未生成'}</span>
            </div>
            : editing && draft
              ? <div className="meeting-minutes-editor">
                <MinutesField label="一、会议摘要" value={draft.summary} rows={5} onChange={(value) => setDraft({ ...draft, summary: value })} />
                <MinutesField label="二、讨论观点" value={draft.viewpoints} rows={6} onChange={(value) => setDraft({ ...draft, viewpoints: value })} />
                <MinutesField label="三、会议决议" value={draft.decisions} rows={5} onChange={(value) => setDraft({ ...draft, decisions: value })} />
                <MinutesField label="四、待办清单" value={draft.todos} rows={6} onChange={(value) => setDraft({ ...draft, todos: value })} />
                <MinutesField label="五、遗留问题" value={draft.openIssues} rows={4} onChange={(value) => setDraft({ ...draft, openIssues: value })} />
              </div>
              : <div className="meeting-minutes-view">
                <MinutesSection title="一、会议摘要" content={currentMinutes.summary} />
                <MinutesSection title="二、讨论观点" content={currentMinutes.viewpoints} />
                <MinutesSection title="三、会议决议" content={currentMinutes.decisions} />
                <MinutesSection title="四、待办清单" content={currentMinutes.todos} todo />
                <MinutesSection title="五、遗留问题" content={currentMinutes.openIssues} />
                <footer className="meeting-minutes-footnote">
                  {currentMinutes.modelName ? `由 ${currentMinutes.modelName} 生成` : '由内置规则生成'}
                  {currentMinutes.edited === 1 && ' · 已手动编辑'} · 更新于 {currentMinutes.updateTime}
                </footer>
              </div>}
        </div>}
      </>}
  </div>
}

function MinutesSection({ title, content, todo = false }: { title: string; content: string; todo?: boolean }) {
  return <section className="minutes-section">
    <h3>{title}</h3>
    {content?.trim()
      ? <pre className={todo ? 'minutes-todo' : ''}>{content}</pre>
      : <p className="minutes-empty">（无内容）</p>}
  </section>
}

function MinutesField({ label, value, rows, onChange }: { label: string; value: string; rows: number; onChange: (value: string) => void }) {
  return <label className="minutes-field">
    <span>{label}</span>
    <textarea value={value} rows={rows} onChange={(event) => onChange(event.target.value)} />
  </label>
}
