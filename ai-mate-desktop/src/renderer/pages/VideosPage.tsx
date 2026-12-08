/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { CircleAlert, Clock3, Download, Film, FolderOpen, LoaderCircle, RefreshCw, Settings2, Sparkles, Trash2, Wand2 } from 'lucide-react'
import type { VideoAspectRatio, VideoProviderProfile, VideoRecord, VideoResolution } from '@shared/types'
import { videoLimits, videoStatusLabel, videoTaskActive } from '@shared/video-types'
import { fileManagerName } from '@shared/platform'
import { PageHeader, Toggle } from '../components/ui'

interface Props {
  notify: (message: string, error?: boolean) => void
  onOpenVideoSettings?: () => void
}

const RATIOS: Array<{ value: VideoAspectRatio; label: string }> = [
  { value: '16:9', label: '横屏 16:9' },
  { value: '9:16', label: '竖屏 9:16' },
  { value: '1:1', label: '方形 1:1' },
  { value: '4:3', label: '4:3' },
  { value: '3:4', label: '3:4' },
]

function formatSize(bytes: number): string {
  if (!bytes) return '—'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function statusClass(record: VideoRecord): string {
  if (record.status === 'succeeded') return 'done'
  if (record.status === 'failed' || record.status === 'cancelled') return 'failed'
  return 'running'
}

export default function VideosPage({ notify, onOpenVideoSettings }: Props) {
  const [videos, setVideos] = useState<VideoRecord[]>([])
  const [providers, setProviders] = useState<VideoProviderProfile[]>([])
  const [activeProvider, setActiveProvider] = useState<VideoProviderProfile | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [listLoading, setListLoading] = useState(true)
  const [prompt, setPrompt] = useState('')
  const [negativePrompt, setNegativePrompt] = useState('')
  const [ratio, setRatio] = useState<VideoAspectRatio>('16:9')
  const [resolution, setResolution] = useState<VideoResolution>('720P')
  const [duration, setDuration] = useState(5)
  const [generateAudio, setGenerateAudio] = useState(true)
  const [watermark, setWatermark] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const loadList = useCallback(async () => {
    try {
      const list = await window.desktop.listVideos()
      setVideos(list)
      return list
    } catch (error) {
      notify(String(error), true)
      return []
    } finally {
      setListLoading(false)
    }
  }, [notify])

  const loadProviders = useCallback(async () => {
    try {
      const [list, active] = await Promise.all([
        window.desktop.listVideoProviders(),
        window.desktop.activeVideoProvider(),
      ])
      setProviders(list)
      setActiveProvider(active || null)
    } catch {
      setProviders([])
      setActiveProvider(null)
    }
  }, [])

  useEffect(() => {
    void loadList()
    void loadProviders()
  }, [loadList, loadProviders])

  const hasRunning = useMemo(() => videos.some((record) => videoTaskActive(record.status)), [videos])
  useEffect(() => {
    if (!hasRunning) return
    const timer = window.setInterval(() => { void loadList() }, 4000)
    return () => window.clearInterval(timer)
  }, [hasRunning, loadList])

  const limits = useMemo(() => videoLimits(activeProvider?.kind || 'dashscope-wan', activeProvider?.model || ''), [activeProvider])
  const audioLocked = activeProvider?.kind === 'dashscope-wan'
  const durations = useMemo(() => {
    const values = [2, 5, 10, 15, 30].filter((value) => value >= limits.minDuration && value <= limits.maxDuration)
    return values.length ? values : [limits.minDuration]
  }, [limits])

  useEffect(() => {
    if (!limits.resolutions.includes(resolution)) setResolution(limits.resolutions[0])
    if (!durations.includes(duration)) setDuration(durations.includes(5) ? 5 : durations[0])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [limits])

  const selected = useMemo(() => videos.find((record) => record.id === selectedId) || null, [videos, selectedId])

  const submit = async () => {
    if (submitting) return
    if (!activeProvider) {
      notify('尚未配置视频生成服务，请先在「设置 → 文生视频」中添加并启用一个服务', true)
      onOpenVideoSettings?.()
      return
    }
    if (!prompt.trim()) {
      notify('请先描述你想生成的视频', true)
      return
    }
    setSubmitting(true)
    try {
      const record = await window.desktop.submitVideo({
        prompt: prompt.trim(),
        negativePrompt: negativePrompt.trim() || undefined,
        ratio,
        resolution,
        durationSeconds: duration,
        generateAudio: audioLocked ? true : generateAudio,
        watermark,
      })
      notify('视频任务已提交，生成完成后会自动下载到本机')
      setSelectedId(record.id)
      await loadList()
    } catch (error) {
      notify(String(error), true)
      await loadList()
    } finally {
      setSubmitting(false)
    }
  }

  const retry = async (record: VideoRecord) => {
    try {
      await window.desktop.retryVideo(record.id)
      notify('已重新提交视频任务')
      await loadList()
    } catch (error) {
      notify(String(error), true)
    }
  }

  const remove = async (record: VideoRecord) => {
    if (!window.confirm(`确定删除视频「${record.title}」吗？本地视频文件也会一并删除。`)) return
    try {
      await window.desktop.deleteVideo(record.id)
      if (selectedId === record.id) setSelectedId(null)
      await loadList()
      notify('视频已删除')
    } catch (error) {
      notify(String(error), true)
    }
  }

  const rename = async (record: VideoRecord) => {
    const title = window.prompt('修改视频标题', record.title)
    if (title === null) return
    try {
      await window.desktop.renameVideo(record.id, title)
      await loadList()
      notify('标题已更新')
    } catch (error) {
      notify(String(error), true)
    }
  }

  const exportVideo = async (record: VideoRecord) => {
    try {
      const path = await window.desktop.exportVideo(record.id)
      if (path) notify(`视频已导出到 ${path}`)
    } catch (error) {
      notify(String(error), true)
    }
  }

  const reveal = async (record: VideoRecord) => {
    try {
      const path = await window.desktop.getVideoFilePath(record.id)
      await window.desktop.showInFolder(path)
    } catch (error) {
      notify(String(error), true)
    }
  }

  return <div className="page-container videos-page">
    <PageHeader eyebrow="TEXT TO VIDEO" title="文生视频" description="用一句话描述画面，调用通义万相或火山 Seedance 生成视频。任务在后台异步执行，完成后自动下载到本机。" />
    <div className="videos-layout">
      <aside className="videos-side">
        <section className="video-create-card">
          <div className="video-create-head">
            <span className="video-create-icon"><Sparkles size={18} /></span>
            <div><strong>创建视频</strong><small>{activeProvider ? activeProvider.name : '尚未配置视频服务'}</small></div>
            <button className="icon-button" title="视频服务设置" aria-label="视频服务设置" onClick={() => onOpenVideoSettings?.()}><Settings2 size={16} /></button>
          </div>

          {!activeProvider && <div className="video-provider-warning">
            <CircleAlert size={15} />
            <span>请先在设置中添加通义万相或火山方舟 Seedance 服务。</span>
            <button className="secondary-button small" onClick={() => onOpenVideoSettings?.()}>去配置</button>
          </div>}

          <div className="form-field">
            <label htmlFor="video-prompt">画面描述</label>
            <textarea
              id="video-prompt"
              rows={4}
              value={prompt}
              maxLength={5000}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="例如：一只橘猫在洒满阳光的木地板上伸懒腰，镜头缓慢推近，暖色调，电影质感"
            />
            <small className="video-field-hint">{prompt.length} / 5000 · 描述越具体，画面越稳定</small>
          </div>

          <div className="form-field">
            <label htmlFor="video-negative">反向提示词（可选）</label>
            <input
              id="video-negative"
              value={negativePrompt}
              maxLength={500}
              onChange={(event) => setNegativePrompt(event.target.value)}
              placeholder="不希望出现的元素，如：模糊、低分辨率、多余手指"
            />
          </div>

          <div className="form-field">
            <label>画面比例</label>
            <div className="video-ratio-grid">
              {RATIOS.map((item) => <button
                type="button"
                key={item.value}
                className={`video-ratio-chip ${ratio === item.value ? 'active' : ''}`}
                onClick={() => setRatio(item.value)}
              >{item.label}</button>)}
            </div>
          </div>

          <div className="video-form-grid">
            <div className="form-field">
              <label htmlFor="video-resolution">分辨率</label>
              <select id="video-resolution" value={resolution} onChange={(event) => setResolution(event.target.value as VideoResolution)}>
                {limits.resolutions.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="video-duration">时长</label>
              <select id="video-duration" value={duration} onChange={(event) => setDuration(Number(event.target.value))}>
                {durations.map((value) => <option key={value} value={value}>{value} 秒</option>)}
              </select>
            </div>
          </div>

          <div className={`video-switch-row ${audioLocked ? 'locked' : ''}`}>
            <div><strong>生成同步声音</strong><small>{audioLocked ? '通义万相会根据画面自动配音，暂不支持关闭' : '人声、音效与背景音乐'}</small></div>
            <Toggle checked={audioLocked ? true : generateAudio} onChange={(value) => { if (!audioLocked) setGenerateAudio(value) }} />
          </div>
          <div className="video-switch-row">
            <div><strong>添加 AI 水印</strong><small>右下角展示 AI 生成标识</small></div>
            <Toggle checked={watermark} onChange={setWatermark} />
          </div>

          <button className="primary-button video-submit" disabled={submitting || !activeProvider} onClick={() => void submit()}>
            {submitting ? <LoaderCircle className="spin" size={15} /> : <Wand2 size={15} />}{submitting ? '正在提交…' : '生成视频'}
          </button>
          <p className="video-cost-hint">视频生成按秒计费，请确认参数后再提交。任务通常需要 1～5 分钟。</p>
        </section>
      </aside>

      <main className="videos-main">
        <div className="videos-main-head">
          <div><h2>我的视频</h2><p>{videos.length ? `共 ${videos.length} 个任务` : '生成的视频会保存在本机'}</p></div>
          <button className="secondary-button small" onClick={() => void loadList()}><RefreshCw size={13} />刷新</button>
        </div>

        {selected && <section className="video-preview-card">
          <div className="video-preview-stage">
            {selected.status === 'succeeded'
              ? <video key={selected.id} controls preload="metadata" src={`aimate-video://video/${selected.id}`} />
              : <div className="video-preview-placeholder">
                {videoTaskActive(selected.status)
                  ? <><LoaderCircle className="spin" size={30} /><strong>{videoStatusLabel(selected.status)}…</strong><span>{selected.providerName} · {selected.model}</span><small>完成后会自动下载并在此播放，可以先去处理其他工作。</small></>
                  : <><CircleAlert size={30} /><strong>{videoStatusLabel(selected.status)}</strong><span>{selected.errorMessage || '视频未能生成'}</span></>}
              </div>}
          </div>
          <div className="video-preview-info">
            <div className="video-preview-title">
              <div><h3>{selected.title}</h3><span className={`video-status-badge ${statusClass(selected)}`}>{videoStatusLabel(selected.status)}</span></div>
              <div className="video-preview-actions">
                {selected.status === 'succeeded' && <>
                  <button className="secondary-button small" onClick={() => void exportVideo(selected)}><Download size={13} />导出</button>
                  <button className="secondary-button small" onClick={() => void reveal(selected)}><FolderOpen size={13} />在{fileManagerName()}中显示</button>
                </>}
                {!videoTaskActive(selected.status) && <button className="secondary-button small" onClick={() => void retry(selected)}><RefreshCw size={13} />重新生成</button>}
                <button className="secondary-button small" onClick={() => void rename(selected)}>重命名</button>
                <button className="icon-button danger" title="删除" onClick={() => void remove(selected)}><Trash2 size={15} /></button>
              </div>
            </div>
            <p className="video-preview-prompt">{selected.prompt}</p>
            <div className="video-preview-meta">
              <span>{selected.providerName}</span>
              <span>{selected.model}</span>
              <span>{selected.ratio} · {selected.resolution} · {selected.durationSeconds}s</span>
              {selected.status === 'succeeded' && <span>{formatSize(selected.fileSize)}</span>}
              <span>{selected.createTime}</span>
            </div>
            {selected.errorMessage && selected.status === 'failed' && <div className="video-error"><CircleAlert size={14} /><span>{selected.errorMessage}</span></div>}
          </div>
        </section>}

        <div className="video-list">
          {listLoading && <div className="video-empty"><LoaderCircle className="spin" size={16} />正在读取视频…</div>}
          {!listLoading && videos.length === 0 && <div className="video-empty"><Film size={26} /><strong>还没有生成过视频</strong><span>在左侧描述一个画面，提交你的第一个视频任务。</span></div>}
          {videos.map((record) => <button
            type="button"
            key={record.id}
            className={`video-list-item ${record.id === selectedId ? 'active' : ''}`}
            onClick={() => setSelectedId(record.id)}
          >
            <span className="video-list-thumb">{record.status === 'succeeded' ? <Film size={18} /> : videoTaskActive(record.status) ? <LoaderCircle className="spin" size={18} /> : <CircleAlert size={18} />}</span>
            <span className="video-list-body">
              <strong>{record.title}</strong>
              <small>{record.providerName} · {record.ratio} · {record.durationSeconds}s</small>
              <span className="video-list-time"><Clock3 size={11} />{record.createTime}</span>
            </span>
            <span className={`video-status-badge ${statusClass(record)}`}>{videoStatusLabel(record.status)}</span>
          </button>)}
        </div>

        {providers.length === 0 && <div className="video-config-tip">
          <Settings2 size={15} />
          <span>提示：通义万相与火山 Seedance 都需要在设置中填写 API Key。</span>
          <button className="secondary-button small" onClick={() => onOpenVideoSettings?.()}>配置视频服务</button>
        </div>}
      </main>
    </div>
  </div>
}
