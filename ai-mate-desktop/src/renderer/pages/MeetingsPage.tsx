/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { AudioLines, CircleAlert, FileAudio, ListFilter, LoaderCircle, Mic, Plus, RefreshCw, Search, Settings2, Square, Trash2, Upload } from 'lucide-react'
import type { AsrProviderProfile, MeetingDetail, MeetingRecord } from '@shared/types'
import { formatDurationSeconds, formatTimestamp, meetingProcessing, meetingSourceLabel, meetingStatusLabel } from '@shared/meeting'
import { microphonePermissionPath, osDisplayName } from '@shared/platform'
import { PageHeader } from '../components/ui'
import { MeetingRecorder } from '../meeting/recorder'
import type { LiveChunk } from '../meeting/recorder'
import MeetingDetailPanel from '../meeting/MeetingDetailPanel'
import { normalizeMeetingAudio } from '../meeting/audio-file'

interface Props {
  notify: (message: string, error?: boolean) => void
  onOpenAsrSettings?: () => void
}

/** 实时预览的一段文字。pending 表示该段还在识别中。 */
interface LiveLine {
  id: number
  text: string
  pending: boolean
}

export default function MeetingsPage({ notify, onOpenAsrSettings }: Props) {
  const [meetings, setMeetings] = useState<MeetingRecord[]>([])
  const [listLoading, setListLoading] = useState(true)
  const [keyword, setKeyword] = useState('')
  const [activeId, setActiveId] = useState<number | null>(null)
  const [detail, setDetail] = useState<MeetingDetail | null>(null)
  const [uploading, setUploading] = useState(false)
  const [recording, setRecording] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [micPending, setMicPending] = useState(false)
  const [liveLines, setLiveLines] = useState<LiveLine[]>([])
  const [asrProvider, setAsrProvider] = useState<AsrProviderProfile | null>(null)
  const recorderRef = useRef<MeetingRecorder | null>(null)
  const liveIdRef = useRef(0)

  const loadList = useCallback(async (search?: string) => {
    try {
      const list = await window.desktop.listMeetings(search)
      setMeetings(list)
      return list
    } catch (error) {
      notify(String(error), true)
      return []
    } finally {
      setListLoading(false)
    }
  }, [notify])

  const loadDetail = useCallback(async (id: number) => {
    try {
      const value = await window.desktop.getMeetingDetail(id)
      setDetail(value)
      setMeetings((current) => current.map((item) => item.id === id ? value.meeting : item))
      return value
    } catch (error) {
      notify(String(error), true)
      return null
    }
  }, [notify])

  useEffect(() => { void loadList() }, [loadList])
  useEffect(() => {
    void window.desktop.activeAsrProvider().then((provider) => setAsrProvider(provider || null)).catch(() => setAsrProvider(null))
  }, [])

  // 异步任务轮询：处理中的会议每 3 秒刷新一次详情，完成/失败自动停止。
  const processing = detail ? meetingProcessing(detail.meeting.taskStatus) : false
  useEffect(() => {
    if (!activeId || !processing) return
    const timer = window.setInterval(() => { void loadDetail(activeId) }, 3000)
    return () => window.clearInterval(timer)
  }, [activeId, processing, loadDetail])

  // 列表里其他正在处理的任务也低频刷新状态徽标。
  useEffect(() => {
    const hasRunning = meetings.some((item) => meetingProcessing(item.taskStatus))
    if (!hasRunning) return
    const timer = window.setInterval(() => { void loadList(keyword) }, 6000)
    return () => window.clearInterval(timer)
  }, [meetings, keyword, loadList])

  useEffect(() => {
    if (!recording) return
    const timer = window.setInterval(() => setElapsed(recorderRef.current?.elapsedSeconds() || 0), 500)
    return () => window.clearInterval(timer)
  }, [recording])

  useEffect(() => () => { void recorderRef.current?.cancel() }, [])

  const assertAsrReady = useCallback(async (): Promise<boolean> => {
    try {
      const provider = await window.desktop.activeAsrProvider()
      setAsrProvider(provider || null)
      if (!provider) {
        notify('尚未配置语音识别服务，请先在「偏好设置 → 语音识别」中添加并启用一个 ASR 服务', true)
        onOpenAsrSettings?.()
        return false
      }
      return true
    } catch (error) {
      notify(String(error), true)
      return false
    }
  }, [notify, onOpenAsrSettings])

  /** 处理录音器切出的一段语音：先占位显示「识别中」，拿到文本后回填。 */
  const handleLiveChunk = useCallback((chunk: LiveChunk) => {
    const id = ++liveIdRef.current
    setLiveLines((current) => [...current, { id, text: '', pending: true }])
    void window.desktop.liveTranscribe(chunk.wav)
      .then((text) => {
        setLiveLines((current) => current.map((line) =>
          line.id === id ? { ...line, text: text || '（未识别到清晰语音）', pending: false } : line))
      })
      .catch(() => {
        setLiveLines((current) => current.map((line) =>
          line.id === id ? { ...line, text: '（该段识别失败，最终结果以录音结束后为准）', pending: false } : line))
      })
  }, [])

  const selectMeeting = async (id: number) => {
    setActiveId(id)
    setDetail(null)
    await loadDetail(id)
  }

  const afterCreated = async (meeting: MeetingRecord) => {
    await loadList(keyword)
    setActiveId(meeting.id)
    setDetail(null)
    await loadDetail(meeting.id)
  }

  const startRecording = async () => {
    if (recording || micPending) return
    if (!(await assertAsrReady())) return
    setMicPending(true)
    try {
      const granted = await window.desktop.prepareMeetingMicrophone()
      if (!granted) {
        notify(`未获得麦克风权限，请在 ${osDisplayName()}「${microphonePermissionPath()}」中允许 AI Mate 访问`, true)
        return
      }
      const recorder = new MeetingRecorder({ onChunk: handleLiveChunk })
      await recorder.start()
      recorderRef.current = recorder
      setElapsed(0)
      setLiveLines([])
      setRecording(true)
      notify('正在录音，文字将实时显示，点击「完成并生成纪要」结束')
    } catch (error) {
      notify(`无法开始录音：${String(error)}`, true)
      recorderRef.current = null
    } finally {
      setMicPending(false)
    }
  }

  const stopAndUpload = async () => {
    const recorder = recorderRef.current
    if (!recorder || uploading) return
    setUploading(true)
    try {
      const result = await recorder.stop()
      setRecording(false)
      recorderRef.current = null
      const title = `录音会议 ${new Date().toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`
      const meeting = await window.desktop.uploadMeetingAudio({ title, sourceType: 'mic', fileName: result.fileName, data: result.data })
      notify('录音已保存，正在本机后台生成精确文稿与纪要，实时内容仅供预览')
      await afterCreated(meeting)
      setLiveLines([])
    } catch (error) {
      notify(String(error), true)
    } finally {
      setUploading(false)
    }
  }

  const cancelRecording = async () => {
    await recorderRef.current?.cancel()
    recorderRef.current = null
    setRecording(false)
    setLiveLines([])
    notify('已取消本次录音')
  }

  const uploadFile = async () => {
    if (uploading || recording) return
    if (!(await assertAsrReady())) return
    const picked = await window.desktop.pickMeetingAudioFile()
    if (!picked) return
    setUploading(true)
    try {
      const normalized = await normalizeMeetingAudio(picked)
      const meeting = await window.desktop.uploadMeetingAudio({
        sourceType: 'upload',
        fileName: picked.fileName,
        data: normalized.data,
      })
      notify('音频已导入，正在本机后台转写并生成纪要')
      await afterCreated(meeting)
    } catch (error) {
      notify(String(error), true)
    } finally {
      setUploading(false)
    }
  }

  const removeMeeting = async (meeting: MeetingRecord) => {
    if (!window.confirm(`确定删除会议「${meeting.title}」吗？转写文稿与纪要将一并删除。`)) return
    try {
      await window.desktop.deleteMeeting(meeting.id)
      if (activeId === meeting.id) { setActiveId(null); setDetail(null) }
      await loadList(keyword)
      notify('会议已删除')
    } catch (error) {
      notify(String(error), true)
    }
  }

  return <div className="page-container meetings-page">
    <PageHeader eyebrow="MEETING MINUTES" title="会议纪要" description="录音或上传音频，自动生成带时间戳、区分发言人的转写文稿与结构化会议纪要。音频与数据保存在本机。" />
    <div className="meetings-layout">
      <aside className="meetings-side">
        <section className={`meeting-recorder-card ${recording ? 'recording' : ''}`}>
          <div className="meeting-recorder-head">
            <span className="meeting-recorder-icon"><Mic size={18} /></span>
            <div><strong>录音纪要助手</strong><small>{recording ? '正在录音…' : '实时录制会议音频'}</small></div>
            {recording && <span className="meeting-rec-dot" />}
          </div>
          {recording
            ? <>
              <div className="meeting-rec-timer">{formatTimestamp(elapsed * 1000)}</div>
              <div className="meeting-rec-wave" aria-hidden>{Array.from({ length: 24 }, (_, index) => <i key={index} style={{ animationDelay: `${index * 70}ms` }} />)}</div>
              <p className="meeting-rec-live-hint">
                {liveLines.some((line) => line.pending)
                  ? <><LoaderCircle className="spin" size={12} />正在实时识别…</>
                  : '说话停顿后自动识别，文字显示在右侧'}
              </p>
              <div className="meeting-rec-actions">
                <button className="primary-button" disabled={uploading} onClick={() => void stopAndUpload()}>
                  {uploading ? <LoaderCircle className="spin" size={15} /> : <Square size={14} />}完成并生成纪要
                </button>
                <button className="ghost-button" disabled={uploading} onClick={() => void cancelRecording()}>取消</button>
              </div>
            </>
            : <button className="primary-button meeting-rec-start" disabled={micPending || uploading} onClick={() => void startRecording()}>
              {micPending ? <LoaderCircle className="spin" size={15} /> : <Mic size={15} />}开始录音
            </button>}
          <div className="meeting-rec-provider">
            <span title={asrProvider?.name}>ASR：{asrProvider ? `${asrProvider.name} · ${asrProvider.model}` : '未配置'}</span>
            <button type="button" onClick={() => onOpenAsrSettings?.()}><Settings2 size={11} />配置</button>
          </div>
        </section>
        <button className="meeting-upload-card" disabled={uploading || recording} onClick={() => void uploadFile()}>
          {uploading ? <LoaderCircle className="spin" size={17} /> : <Upload size={17} />}
          <span><strong>上传音频文件</strong><small>支持 wav / mp3 / m4a / flac，单文件不超过 300MB</small></span>
        </button>
        <div className="meeting-list-search">
          <Search size={14} />
          <input value={keyword} placeholder="搜索会议标题" onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') void loadList(keyword) }} />
          <button title="刷新列表" aria-label="刷新会议列表" onClick={() => void loadList(keyword)}><RefreshCw size={13} /></button>
        </div>
        <div className="meeting-list">
          {listLoading
            ? <div className="meeting-list-empty"><LoaderCircle className="spin" size={20} /><span>正在加载会议…</span></div>
            : meetings.length === 0
              ? <div className="meeting-list-empty"><AudioLines size={26} /><strong>还没有会议记录</strong><span>录一段会议，或上传音频试试</span></div>
              : meetings.map((meeting) => <article key={meeting.id}
                className={`meeting-list-item ${activeId === meeting.id ? 'active' : ''} status-${meeting.taskStatus}`}
                onClick={() => void selectMeeting(meeting.id)}>
                <div className="meeting-item-top">
                  <strong>{meeting.title}</strong>
                  <button className="meeting-item-delete" title="删除会议" aria-label={`删除会议 ${meeting.title}`}
                    onClick={(event) => { event.stopPropagation(); void removeMeeting(meeting) }}><Trash2 size={13} /></button>
                </div>
                <div className="meeting-item-meta">
                  <span>{meetingSourceLabel(meeting.sourceType)}</span>
                  {meeting.durationSeconds > 0 && <span>{formatDurationSeconds(meeting.durationSeconds)}</span>}
                  <time>{meeting.createTime.slice(5, 16)}</time>
                </div>
                <div className={`meeting-item-status status-${meeting.taskStatus}`}>
                  {meetingProcessing(meeting.taskStatus) && <LoaderCircle className="spin" size={11} />}
                  {(meeting.taskStatus === 'failed' || meeting.taskStatus === 'asr_failed') && <CircleAlert size={11} />}
                  {meetingStatusLabel(meeting.taskStatus)}
                </div>
              </article>)}
        </div>
      </aside>
      <main className="meetings-main">
        {recording
          ? <section className="meeting-live-panel" aria-live="polite">
            <div className="meeting-live-head">
              <span className="meeting-rec-dot" />
              <strong>实时转写预览</strong>
              <small>识别中内容可能调整，精确文稿与说话人在结束后生成</small>
            </div>
            {liveLines.length === 0
              ? <div className="meeting-live-empty">
                <Mic size={28} />
                <p>{liveLines.some((line) => line.pending) ? '正在识别第一段…' : '请开始讲话，停顿后这里会实时显示文字'}</p>
              </div>
              : <div className="meeting-live-body">
                {liveLines.map((line, index) => <p key={line.id} className={line.pending ? 'live-line pending' : 'live-line'}>
                  <span className="live-line-index">{index + 1}</span>
                  <span className="live-line-text">
                    {line.text || '正在识别…'}
                    {line.pending && <LoaderCircle className="spin live-line-spinner" size={12} />}
                  </span>
                </p>)}
              </div>}
          </section>
          : activeId
            ? detail
              ? <MeetingDetailPanel key={detail.meeting.id} detail={detail} onRefresh={() => loadDetail(detail.meeting.id)} notify={notify} />
              : <div className="meeting-detail-loading"><LoaderCircle className="spin" size={24} /><span>正在加载会议详情…</span></div>
            : <div className="meeting-detail-empty">
              <FileAudio size={44} />
              <h3>选择左侧会议，或创建新记录</h3>
              <p><ListFilter size={13} />转写文稿支持点击任意一句定位音频回放；纪要支持简洁/正式切换、在线编辑与导出文本。</p>
              <button className="secondary-button" onClick={() => void uploadFile()}><Plus size={15} />上传第一段音频</button>
            </div>}
      </main>
    </div>
  </div>
}
