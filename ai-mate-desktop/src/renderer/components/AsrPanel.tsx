/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useEffect, useState } from 'react'
import { AudioLines, Check, CircleAlert, Cloud, ExternalLink, Flame, KeyRound, LoaderCircle, MessageCircle, PlugZap, Server, Trash2, X } from 'lucide-react'
import type { AsrProviderDraft, AsrProviderKind, AsrProviderProfile, AsrProviderTemplate } from '@shared/types'
import { asrKeyOptional, asrTemplateFor } from '@shared/asr-types'
import { keyStoreName } from '@shared/platform'
import { Modal, Toggle } from './ui'
import { ModelIdPicker } from './ModelIdPicker'

interface Props {
  notify: (message: string, error?: boolean) => void
}

interface EditorState {
  editingId?: string
  kind: AsrProviderKind
  name: string
  baseURL: string
  model: string
  language: string
  appId: string
  resourceId: string
  apiKey: string
  apiSecret: string
  clearApiKey: boolean
  clearApiSecret: boolean
  enabled: boolean
  timeoutSeconds: number
}

const KIND_ICON: Record<AsrProviderKind, typeof AudioLines> = {
  dashscope: Cloud,
  volcengine: Flame,
  xfyun: MessageCircle,
  'openai-compatible': AudioLines,
  'local-http': Server,
}

function blankEditor(template: AsrProviderTemplate): EditorState {
  return {
    kind: template.kind,
    name: template.name,
    baseURL: template.baseURL,
    model: template.model,
    language: template.language,
    appId: '',
    resourceId: template.kind === 'volcengine' ? 'volc.bigasr.auc_turbo' : '',
    apiKey: '',
    apiSecret: '',
    clearApiKey: false,
    clearApiSecret: false,
    enabled: true,
    timeoutSeconds: template.kind === 'xfyun' ? 600 : 180,
  }
}

export default function AsrPanel({ notify }: Props) {
  const [templates, setTemplates] = useState<AsrProviderTemplate[]>([])
  const [providers, setProviders] = useState<AsrProviderProfile[]>([])
  const [activeId, setActiveId] = useState<string | undefined>()
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)

  const refresh = async () => {
    const [list, active] = await Promise.all([
      window.desktop.listAsrProviders(),
      window.desktop.activeAsrProvider(),
    ])
    setProviders(list)
    setActiveId(active?.id)
  }

  useEffect(() => {
    let mounted = true
    void (async () => {
      try {
        const [list, active, allTemplates] = await Promise.all([
          window.desktop.listAsrProviders(),
          window.desktop.activeAsrProvider(),
          window.desktop.asrTemplates(),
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

  const templateOf = (kind: AsrProviderKind) => templates.find((item) => item.kind === kind) || asrTemplateFor(kind)

  const startCreate = (template: AsrProviderTemplate) => setEditor(blankEditor(template))

  const startEdit = (profile: AsrProviderProfile) => setEditor({
    editingId: profile.id,
    kind: profile.kind,
    name: profile.name,
    baseURL: profile.baseURL,
    model: profile.model,
    language: profile.language,
    appId: profile.appId || '',
    resourceId: profile.resourceId || '',
    apiKey: '',
    apiSecret: '',
    clearApiKey: false,
    clearApiSecret: false,
    enabled: profile.enabled,
    timeoutSeconds: profile.timeoutSeconds,
  })

  const buildDraft = (state: EditorState): AsrProviderDraft => ({
    id: state.editingId,
    name: state.name.trim(),
    kind: state.kind,
    baseURL: state.baseURL.trim(),
    model: state.model.trim() || undefined,
    language: state.language.trim() || undefined,
    appId: state.appId.trim() || undefined,
    resourceId: state.resourceId.trim() || undefined,
    apiKey: state.apiKey.trim() || undefined,
    apiSecret: state.apiSecret.trim() || undefined,
    clearApiKey: state.clearApiKey,
    clearApiSecret: state.clearApiSecret,
    enabled: state.enabled,
    timeoutSeconds: state.timeoutSeconds,
  })

  const validate = (state: EditorState): string | null => {
    if (!state.name.trim()) return '请填写服务名称'
    const scheme = state.kind === 'xfyun' ? /^wss?:\/\// : /^https?:\/\//
    if (!scheme.test(state.baseURL.trim())) return state.kind === 'xfyun' ? '讯飞地址需以 wss:// 开头' : '服务地址需以 http:// 或 https:// 开头'
    if (!state.model.trim()) return '请填写模型或引擎名称'
    if ((state.kind === 'volcengine' || state.kind === 'xfyun') && !state.appId.trim()) return '请填写 AppID'
    if (state.kind === 'xfyun' && !state.apiSecret.trim()) {
      const existing = state.editingId ? providers.find((item) => item.id === state.editingId) : undefined
      if (!existing?.hasApiSecret || state.clearApiSecret) return '请填写 APISecret'
    }
    if (!asrKeyOptional(state.kind, state.baseURL)) {
      const existing = state.editingId ? providers.find((item) => item.id === state.editingId) : undefined
      const hasStored = Boolean(existing?.hasApiKey && !existing.keyInvalid && !state.clearApiKey)
      if (!state.apiKey.trim() && !hasStored) return '请填写 API Key / Access Token'
    }
    if (state.editingId) {
      const existing = providers.find((item) => item.id === state.editingId)
      if (existing?.keyInvalid && !state.apiKey.trim() && !state.clearApiKey) return '已保存的密钥无法解密，请重新填写'
    }
    return null
  }

  const runTest = async () => {
    if (!editor) return
    const error = validate(editor)
    if (error) { notify(error, true); return }
    setTesting(true)
    try {
      const result = await window.desktop.testAsrProvider(buildDraft(editor))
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
        ? await window.desktop.updateAsrProvider(editor.editingId, draft)
        : await window.desktop.createAsrProvider(draft)
      const active = await window.desktop.activeAsrProvider()
      if (!active) await window.desktop.setActiveAsrProvider(saved.id)
      setEditor(null)
      notify('语音识别服务已保存')
      await refresh()
    } catch (error) {
      notify(String(error), true)
    } finally {
      setSaving(false)
    }
  }

  const remove = async (profile: AsrProviderProfile) => {
    if (!window.confirm(`确定删除语音识别服务「${profile.name}」吗？已保存的密钥也会一并删除。`)) return
    try {
      const result = await window.desktop.deleteAsrProvider(profile.id)
      setProviders(result.providers)
      setActiveId(result.active?.id)
      notify('语音识别服务已删除')
    } catch (error) {
      notify(String(error), true)
    }
  }

  const activate = async (profile: AsrProviderProfile) => {
    try {
      await window.desktop.setActiveAsrProvider(profile.id)
      setActiveId(profile.id)
      notify(`已切换到「${profile.name}」`)
      await refresh()
    } catch (error) {
      notify(String(error), true)
    }
  }

  const toggleEnabled = async (profile: AsrProviderProfile) => {
    try {
      await window.desktop.setAsrProviderEnabled(profile.id, !profile.enabled)
      await refresh()
      notify(profile.enabled ? '语音识别服务已停用' : '语音识别服务已启用')
    } catch (error) {
      notify(String(error), true)
    }
  }

  const template = editor ? templateOf(editor.kind) : undefined
  const EditorIcon = editor ? KIND_ICON[editor.kind] : AudioLines

  return <div className="provider-panel asr-panel">
    <div className="provider-panel-header">
      <h2>语音识别</h2>
      <p>配置会议转写与语音输入使用的 ASR 服务。可同时保存通义千问、火山引擎、讯飞、OpenAI 兼容 Whisper 和本地 sherpa-onnx 服务，并随时切换。API Key / Secret 经系统密钥箱加密保存在本机。</p>
    </div>

    {providers.some((profile) => profile.keyInvalid) && <div className="provider-key-warning" role="alert">
      <CircleAlert size={18} />
      <div>
        <strong>检测到 {providers.filter((profile) => profile.keyInvalid).length} 个语音识别服务的密钥已失效</strong>
        <p>常见于未签名预览版更新后签名变化，或{keyStoreName()}发生变化。请重新填写密钥；未失效的服务不受影响。</p>
      </div>
    </div>}

    <div className="provider-template-grid">
      {templates.map((item) => {
        const Icon = KIND_ICON[item.kind]
        return <button type="button" className={`provider-template-card tpl-${item.kind}`} key={item.kind} onClick={() => startCreate(item)}>
          <span className="provider-template-icon"><Icon size={19} /></span>
          <strong>{item.name}</strong>
          <small className={asrKeyOptional(item.kind, item.baseURL) ? 'keyless' : 'needs-key'}>{asrKeyOptional(item.kind, item.baseURL) ? '可免 Key' : '需要密钥'}</small>
        </button>
      })}
    </div>

    <div className="provider-list">
      {loading && <div className="provider-empty"><LoaderCircle className="spin" size={16} />正在读取语音识别服务…</div>}
      {!loading && providers.length === 0 && <div className="provider-empty">尚未配置语音识别服务。点击上方卡片添加一个，会议录音与语音输入即可使用。</div>}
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
                : profile.hasApiKey || profile.hasApiSecret
                  ? <span className="key-badge"><KeyRound size={10} />密钥已保存</span>
                  : <span className="key-badge keyless">免 Key</span>}
            </div>
            <code className="provider-baseurl">{profile.baseURL}</code>
            <div className="asr-provider-meta">
              <span>{profile.model}</span>
              <span>语种 {profile.language}</span>
              {profile.appId && <span>AppID {profile.appId}</span>}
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
        title={editor.editingId ? '编辑语音识别服务' : `新增 · ${template.name}`}
        subtitle="密钥只写入系统密钥箱；测试会发送一段 1.2 秒静音样本验证端点与鉴权，不会上传你的会议音频。"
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
                <label htmlFor="asr-name">服务名称</label>
                <input id="asr-name" value={editor.name} onChange={(event) => setEditor({ ...editor, name: event.target.value })} placeholder="会议转写 · 通义千问" />
              </div>
              <div className="form-field">
                <label>服务类型</label>
                <div className="provider-kind-pill"><EditorIcon size={14} /><span>{template.name}</span></div>
              </div>
            </div>
            <div className="form-field">
              <label htmlFor="asr-baseurl">接口地址</label>
              <input id="asr-baseurl" value={editor.baseURL} onChange={(event) => setEditor({ ...editor, baseURL: event.target.value })} placeholder={template.baseURL} />
              <small className="provider-field-hint">{editor.kind === 'xfyun' ? '讯飞语音听写 WebSocket 地址，通常为 wss://iat-api.xfyun.cn/v2/iat。' : '填写服务根地址，客户端会自动拼接识别接口；本地服务例如 http://127.0.0.1:8000。'}</small>
            </div>
            <div className="provider-editor-grid">
              <div className="form-field">
                <label htmlFor="asr-model">模型 / 引擎</label>
                <ModelIdPicker
                  id="asr-model"
                  value={editor.model}
                  onChange={(model) => setEditor({ ...editor, model })}
                  placeholder={template.model}
                  builtins={template.models || [template.model]}
                  onFetch={() => window.desktop.fetchAsrModels(buildDraft(editor))}
                />
              </div>
              <div className="form-field">
                <label htmlFor="asr-language">语种</label>
                <input id="asr-language" value={editor.language} onChange={(event) => setEditor({ ...editor, language: event.target.value })} placeholder={template.language} />
              </div>
            </div>
            {editor.kind === 'volcengine' && <div className="provider-editor-grid">
              <div className="form-field">
                <label htmlFor="asr-resource">资源 ID</label>
                <input id="asr-resource" value={editor.resourceId} onChange={(event) => setEditor({ ...editor, resourceId: event.target.value })} placeholder="volc.bigasr.auc_turbo" />
                <small className="provider-field-hint">极速版填 volc.bigasr.auc_turbo，标准版填 volc.bigasr.auc。</small>
              </div>
              <div className="form-field">
                <label htmlFor="asr-timeout">单次请求超时（秒）</label>
                <input id="asr-timeout" type="number" min={30} max={1800} value={editor.timeoutSeconds} onChange={(event) => setEditor({ ...editor, timeoutSeconds: Number(event.target.value) })} />
              </div>
            </div>}
            {editor.kind !== 'volcengine' && <div className="form-field">
              <label htmlFor="asr-timeout2">单次请求超时（秒）</label>
              <input id="asr-timeout2" type="number" min={30} max={1800} value={editor.timeoutSeconds} onChange={(event) => setEditor({ ...editor, timeoutSeconds: Number(event.target.value) })} />
            </div>}
            <div className="setting-row">
              <div><strong>启用该服务</strong><p>停用后不会出现在可选列表中；正在使用时会自动切换到其他可用服务。</p></div>
              <Toggle checked={editor.enabled} onChange={(enabled) => setEditor({ ...editor, enabled })} />
            </div>
          </section>

          <section className="provider-editor-section">
            <header className="provider-editor-section-head">
              <span className="provider-editor-section-icon"><KeyRound size={15} /></span>
              <div><h3>身份验证</h3><p>火山使用 Access Token，讯飞需要 APIKey + APISecret；通义千问使用 DashScope API Key。</p></div>
            </header>
            {(editor.kind === 'volcengine' || editor.kind === 'xfyun') && <div className="form-field">
              <label htmlFor="asr-appid">AppID</label>
              <input id="asr-appid" value={editor.appId} onChange={(event) => setEditor({ ...editor, appId: event.target.value })} placeholder="控制台中的应用 ID" />
            </div>}
            <div className="form-field">
              <label htmlFor="asr-apikey">
                {editor.kind === 'volcengine' ? 'Access Token' : 'API Key'}
                {editor.editingId && !editor.clearApiKey && <span className={`saved-label ${providers.find((item) => item.id === editor.editingId)?.keyInvalid ? 'clearing' : ''}`}>{providers.find((item) => item.id === editor.editingId)?.keyInvalid ? '已失效，请重新填写' : '已保存，留空则不修改'}</span>}
                {editor.clearApiKey && <span className="saved-label clearing">保存后清除</span>}
              </label>
              <div className="secret-input">
                <KeyRound size={15} />
                <input id="asr-apikey" type="password" autoComplete="off" value={editor.apiKey} onChange={(event) => setEditor({ ...editor, apiKey: event.target.value, clearApiKey: false })} placeholder={asrKeyOptional(editor.kind, editor.baseURL) ? '本地服务可留空' : 'API Key / Access Token'} />
                {editor.editingId && <button type="button" title="清除已保存密钥" aria-label="清除已保存密钥" onClick={() => setEditor({ ...editor, clearApiKey: true, apiKey: '' })}><X size={14} /></button>}
              </div>
              <div className="provider-field-foot">
                {template.docsUrl ? <a className="docs-link" href={template.docsUrl} target="_blank" rel="noreferrer"><ExternalLink size={11} />如何获取密钥？</a> : <span />}
                <span>{asrKeyOptional(editor.kind, editor.baseURL) ? '本机服务无需密钥' : '密钥保存在系统密钥箱'}</span>
              </div>
            </div>
            {editor.kind === 'xfyun' && <div className="form-field">
              <label htmlFor="asr-apisecret">APISecret {editor.editingId && !editor.clearApiSecret && <span className="saved-label">已保存，留空则不修改</span>}{editor.clearApiSecret && <span className="saved-label clearing">保存后清除</span>}</label>
              <div className="secret-input">
                <KeyRound size={15} />
                <input id="asr-apisecret" type="password" autoComplete="off" value={editor.apiSecret} onChange={(event) => setEditor({ ...editor, apiSecret: event.target.value, clearApiSecret: false })} placeholder="讯飞控制台的 APISecret" />
                {editor.editingId && <button type="button" title="清除已保存 Secret" aria-label="清除已保存 Secret" onClick={() => setEditor({ ...editor, clearApiSecret: true, apiSecret: '' })}><X size={14} /></button>}
              </div>
            </div>}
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
