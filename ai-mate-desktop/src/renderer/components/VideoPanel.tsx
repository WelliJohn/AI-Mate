/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useEffect, useState } from 'react'
import { Check, CircleAlert, Cloud, ExternalLink, Film, Flame, KeyRound, LoaderCircle, PlugZap, Trash2, X } from 'lucide-react'
import type { VideoProviderDraft, VideoProviderKind, VideoProviderProfile, VideoProviderTemplate } from '@shared/types'
import { videoTemplateFor } from '@shared/video-types'
import { keyStoreName } from '@shared/platform'
import { Modal, Toggle } from './ui'
import { ModelIdPicker } from './ModelIdPicker'

interface Props {
  notify: (message: string, error?: boolean) => void
}

interface EditorState {
  editingId?: string
  kind: VideoProviderKind
  name: string
  baseURL: string
  model: string
  apiKey: string
  clearApiKey: boolean
  enabled: boolean
  timeoutSeconds: number
}

const KIND_ICON: Record<VideoProviderKind, typeof Film> = {
  'dashscope-wan': Cloud,
  'volcengine-seedance': Flame,
}

function blankEditor(template: VideoProviderTemplate): EditorState {
  return {
    kind: template.kind,
    name: template.name,
    baseURL: template.baseURL,
    model: template.model,
    apiKey: '',
    clearApiKey: false,
    enabled: true,
    timeoutSeconds: 120,
  }
}

export default function VideoPanel({ notify }: Props) {
  const [templates, setTemplates] = useState<VideoProviderTemplate[]>([])
  const [providers, setProviders] = useState<VideoProviderProfile[]>([])
  const [activeId, setActiveId] = useState<string | undefined>()
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)

  const refresh = async () => {
    const [list, active] = await Promise.all([
      window.desktop.listVideoProviders(),
      window.desktop.activeVideoProvider(),
    ])
    setProviders(list)
    setActiveId(active?.id)
  }

  useEffect(() => {
    let mounted = true
    void (async () => {
      try {
        const [list, active, allTemplates] = await Promise.all([
          window.desktop.listVideoProviders(),
          window.desktop.activeVideoProvider(),
          window.desktop.videoTemplates(),
        ])
        if (!mounted) return
        setProviders(list)
        setActiveId(active?.id)
        setTemplates(allTemplates)
      } catch (error) {
        if (mounted) notify(String(error), true)
      } finally {
        if (mounted) setLoading(false)
      }
    })()
    return () => { mounted = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const templateOf = (kind: VideoProviderKind) => templates.find((item) => item.kind === kind) || videoTemplateFor(kind)

  const startCreate = (template: VideoProviderTemplate) => setEditor(blankEditor(template))

  const startEdit = (profile: VideoProviderProfile) => setEditor({
    editingId: profile.id,
    kind: profile.kind,
    name: profile.name,
    baseURL: profile.baseURL,
    model: profile.model,
    apiKey: '',
    clearApiKey: false,
    enabled: profile.enabled,
    timeoutSeconds: profile.timeoutSeconds,
  })

  const buildDraft = (state: EditorState): VideoProviderDraft => ({
    id: state.editingId,
    name: state.name.trim(),
    kind: state.kind,
    baseURL: state.baseURL.trim(),
    model: state.model.trim() || undefined,
    apiKey: state.apiKey.trim() || undefined,
    clearApiKey: state.clearApiKey,
    enabled: state.enabled,
    timeoutSeconds: state.timeoutSeconds,
  })

  const validate = (state: EditorState): string | null => {
    if (!state.name.trim()) return '请填写服务名称'
    if (!/^https?:\/\//.test(state.baseURL.trim())) return '服务地址需以 http:// 或 https:// 开头'
    if (!state.model.trim()) return '请选择模型'
    const existing = state.editingId ? providers.find((item) => item.id === state.editingId) : undefined
    const hasStored = Boolean(existing?.hasApiKey && !existing.keyInvalid && !state.clearApiKey)
    if (!state.apiKey.trim() && !hasStored) return '请填写 API Key'
    if (existing?.keyInvalid && !state.apiKey.trim() && !state.clearApiKey) return '已保存的密钥无法解密，请重新填写'
    return null
  }

  const runTest = async () => {
    if (!editor) return
    const error = validate(editor)
    if (error) { notify(error, true); return }
    setTesting(true)
    try {
      const result = await window.desktop.testVideoProvider(buildDraft(editor))
      notify(result.success ? `${result.message} · 延迟 ${result.latency}ms` : (result.message || '连接失败'), !result.success)
    } catch (error) {
      notify(String(error), true)
    } finally {
      setTesting(false)
    }
  }

  const save = async () => {
    if (!editor) return
    const error = validate(editor)
    if (error) { notify(error, true); return }
    setSaving(true)
    try {
      const draft = buildDraft(editor)
      const saved = editor.editingId
        ? await window.desktop.updateVideoProvider(editor.editingId, draft)
        : await window.desktop.createVideoProvider(draft)
      const active = await window.desktop.activeVideoProvider()
      if (!active) await window.desktop.setActiveVideoProvider(saved.id)
      setEditor(null)
      notify('视频生成服务已保存')
      await refresh()
    } catch (error) {
      notify(String(error), true)
    } finally {
      setSaving(false)
    }
  }

  const remove = async (profile: VideoProviderProfile) => {
    if (!window.confirm(`确定删除视频生成服务「${profile.name}」吗？已保存的密钥也会一并删除。`)) return
    try {
      const result = await window.desktop.deleteVideoProvider(profile.id)
      setProviders(result.providers)
      setActiveId(result.active?.id)
      notify('视频生成服务已删除')
    } catch (error) {
      notify(String(error), true)
    }
  }

  const activate = async (profile: VideoProviderProfile) => {
    try {
      await window.desktop.setActiveVideoProvider(profile.id)
      setActiveId(profile.id)
      notify(`已切换到「${profile.name}」`)
      await refresh()
    } catch (error) {
      notify(String(error), true)
    }
  }

  const toggleEnabled = async (profile: VideoProviderProfile) => {
    try {
      await window.desktop.setVideoProviderEnabled(profile.id, !profile.enabled)
      await refresh()
      notify(profile.enabled ? '视频生成服务已停用' : '视频生成服务已启用')
    } catch (error) {
      notify(String(error), true)
    }
  }

  const template = editor ? templateOf(editor.kind) : undefined
  const EditorIcon = editor ? KIND_ICON[editor.kind] : Film

  return <div className="provider-panel video-panel">
    <div className="provider-panel-header">
      <h2>文生视频</h2>
      <p>配置文生视频使用的模型服务。可同时保存通义万相与火山方舟 Seedance，并随时切换。API Key 经系统密钥箱加密保存在本机，生成结果会自动下载到本地。</p>
    </div>

    {providers.some((profile) => profile.keyInvalid) && <div className="provider-key-warning" role="alert">
      <CircleAlert size={18} />
      <div>
        <strong>检测到 {providers.filter((profile) => profile.keyInvalid).length} 个视频生成服务的密钥已失效</strong>
        <p>常见于未签名预览版更新后签名变化，或{keyStoreName()}发生变化。请重新填写密钥；未失效的服务不受影响。</p>
      </div>
    </div>}

    <div className="provider-template-grid">
      {templates.map((item) => {
        const Icon = KIND_ICON[item.kind]
        return <button type="button" className={`provider-template-card tpl-${item.kind}`} key={item.kind} onClick={() => startCreate(item)}>
          <span className="provider-template-icon"><Icon size={19} /></span>
          <strong>{item.name}</strong>
          <small className="needs-key">需要密钥</small>
        </button>
      })}
    </div>

    <div className="provider-list">
      {loading && <div className="provider-empty"><LoaderCircle className="spin" size={16} />正在读取视频生成服务…</div>}
      {!loading && providers.length === 0 && <div className="provider-empty">尚未配置视频生成服务。点击上方卡片添加一个，即可在「文生视频」页生成视频。</div>}
      {providers.map((profile) => {
        const isActive = profile.id === activeId
        const Icon = KIND_ICON[profile.kind]
        return <div className={`provider-item ${isActive ? 'active' : ''}`} key={profile.id}>
          <div className="provider-item-main">
            <div className="provider-item-title">
              <span className="provider-template-icon tpl-icon-sm" style={{ width: 30, height: 30 }}><Icon size={15} /></span>
              <strong>{profile.name}</strong>
              {isActive && <span className="provider-active-badge"><Check size={11} />使用中</span>}
              <span className="provider-kind">{profile.kind}</span>
              {!profile.enabled && <span className="key-badge keyless">已停用</span>}
              {profile.keyInvalid
                ? <span className="key-badge key-invalid"><CircleAlert size={10} />密钥已失效</span>
                : profile.hasApiKey
                  ? <span className="key-badge"><KeyRound size={10} />密钥已保存</span>
                  : <span className="key-badge key-invalid">未配置密钥</span>}
            </div>
            <code className="provider-baseurl">{profile.baseURL}</code>
            <div className="asr-provider-meta">
              <span>{profile.model}</span>
              <span>超时 {profile.timeoutSeconds}s</span>
            </div>
          </div>
          <div className="provider-item-actions">
            {!isActive && profile.enabled && <button className="secondary-button small" onClick={() => void activate(profile)}>设为使用</button>}
            <button className="secondary-button small" onClick={() => void toggleEnabled(profile)}>{profile.enabled ? '停用' : '启用'}</button>
            <button className="secondary-button small" onClick={() => startEdit(profile)}>编辑</button>
            <button className="icon-button danger" title="删除" onClick={() => void remove(profile)}><Trash2 size={15} /></button>
          </div>
        </div>
      })}
    </div>

    {editor && template && (
      <Modal
        wide
        className="provider-editor-modal"
        title={editor.editingId ? '编辑视频生成服务' : `新增 · ${template.name}`}
        subtitle="测试只会查询一个不存在的任务来验证鉴权与端点，不会创建生成任务，也不产生费用。"
        onClose={() => setEditor(null)}
      >
        <div className="provider-editor">
          <section className="provider-editor-section">
            <header className="provider-editor-section-head">
              <span className="provider-editor-section-icon"><EditorIcon size={15} /></span>
              <div><h3>服务信息</h3><p>{template.help}</p></div>
            </header>
            <div className="provider-editor-grid">
              <div className="form-field">
                <label htmlFor="video-name">服务名称</label>
                <input id="video-name" value={editor.name} onChange={(event) => setEditor({ ...editor, name: event.target.value })} placeholder="文生视频 · 通义万相" />
              </div>
              <div className="form-field">
                <label>服务类型</label>
                <div className="provider-kind-pill"><EditorIcon size={14} /><span>{template.name}</span></div>
              </div>
            </div>
            <div className="form-field">
              <label htmlFor="video-baseurl">接口地址</label>
              <input id="video-baseurl" value={editor.baseURL} onChange={(event) => setEditor({ ...editor, baseURL: event.target.value })} placeholder={template.baseURL} />
              <small className="provider-field-hint">填写服务根地址，客户端会自动拼接创建 / 查询任务接口；百炼可填 https://dashscope.aliyuncs.com，火山方舟可填 https://ark.cn-beijing.volces.com/api/v3。</small>
            </div>
            <div className="provider-editor-grid">
              <div className="form-field">
                <label htmlFor="video-model">模型</label>
                <ModelIdPicker
                  id="video-model"
                  value={editor.model}
                  onChange={(model) => setEditor({ ...editor, model })}
                  placeholder={template.model}
                  builtins={template.models || [template.model]}
                  onFetch={() => window.desktop.fetchVideoModels(buildDraft(editor))}
                />
              </div>
              <div className="form-field">
                <label htmlFor="video-timeout">请求超时（秒）</label>
                <input id="video-timeout" type="number" min={30} max={600} value={editor.timeoutSeconds} onChange={(event) => setEditor({ ...editor, timeoutSeconds: Number(event.target.value) })} />
              </div>
            </div>
            <div className="setting-row">
              <div><strong>启用该服务</strong><p>停用后不会出现在可选列表中；正在使用时会自动切换到其他可用服务。</p></div>
              <Toggle checked={editor.enabled} onChange={(enabled) => setEditor({ ...editor, enabled })} />
            </div>
          </section>

          <section className="provider-editor-section">
            <header className="provider-editor-section-head">
              <span className="provider-editor-section-icon"><KeyRound size={15} /></span>
              <div><h3>身份验证</h3><p>百炼与火山方舟均使用 API Key。密钥只写入系统密钥箱，不会以明文落盘。</p></div>
            </header>
            <div className="form-field">
              <label htmlFor="video-apikey">
                API Key
                {editor.editingId && !editor.clearApiKey && <span className={`saved-label ${providers.find((item) => item.id === editor.editingId)?.keyInvalid ? 'clearing' : ''}`}>{providers.find((item) => item.id === editor.editingId)?.keyInvalid ? '已失效，请重新填写' : '已保存，留空则不修改'}</span>}
                {editor.clearApiKey && <span className="saved-label clearing">保存后清除</span>}
              </label>
              <div className="secret-input">
                <KeyRound size={15} />
                <input id="video-apikey" type="password" autoComplete="off" value={editor.apiKey} onChange={(event) => setEditor({ ...editor, apiKey: event.target.value, clearApiKey: false })} placeholder="API Key" />
                {editor.editingId && <button type="button" title="清除已保存密钥" aria-label="清除已保存密钥" onClick={() => setEditor({ ...editor, clearApiKey: true, apiKey: '' })}><X size={14} /></button>}
              </div>
              <div className="provider-field-foot">
                {template.docsUrl ? <a className="docs-link" href={template.docsUrl} target="_blank" rel="noreferrer"><ExternalLink size={11} />如何获取密钥？</a> : <span />}
                <span>密钥保存在系统密钥箱</span>
              </div>
            </div>
          </section>

          <div className="provider-editor-actions">
            <button className="secondary-button" disabled={testing || saving} onClick={() => void runTest()}>
              {testing ? <LoaderCircle className="spin" size={14} /> : <PlugZap size={14} />}{testing ? '正在测试…' : '测试连接'}
            </button>
            <div className="provider-editor-actions-right">
              <button className="ghost-button" disabled={saving} onClick={() => setEditor(null)}>取消</button>
              <button className="primary-button" disabled={saving} onClick={() => void save()}>{saving ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />}{saving ? '保存中…' : '保存'}</button>
            </div>
          </div>
        </div>
      </Modal>
    )}
  </div>
}
