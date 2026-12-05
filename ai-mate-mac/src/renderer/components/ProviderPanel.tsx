/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useEffect, useState } from 'react'
import { Bot, Boxes, Brain, Check, CircleAlert, Cloud, Cloudy, Cpu, ExternalLink, KeyRound, LoaderCircle, MessageCircle, Minimize2, Moon, Network, PlugZap, Plus, RefreshCw, Sailboat, Server, SlidersHorizontal, Smartphone, Sparkles, Trash2, X, Zap } from 'lucide-react'
import type { ProviderDraft, ProviderHealth, ProviderProfile, ProviderTemplate, ProviderModel, ProviderKind } from '@shared/types'
import { isKeylessAllowed } from '@shared/provider-types'
import { keyStoreName } from '@shared/platform'
import { Modal } from './ui'

interface Props {
  notify: (message: string, error?: boolean) => void
  /** 数据变化后通知外层刷新 bootstrap。 */
  onChanged: (providers: ProviderProfile[], activeId?: string) => void
}

interface EditorState {
  editingId?: string
  kind: ProviderTemplate['kind']
  name: string
  baseURL: string
  apiKey: string
  clearApiKey: boolean
  modelsText: string
  activeModelId: string
  temperature: number
  maxTokens: number
}

const KIND_ICON: Record<ProviderKind, typeof Bot> = {
  dashscope: Cloud,
  volcengine: Zap,
  deepseek: Bot,
  tencent: MessageCircle,
  moonshot: Moon,
  zhipu: Brain,
  minimax: Minimize2,
  qianfan: Sailboat,
  huaweicloud: Cloudy,
  xiaomi: Smartphone,
  ollama: Cpu,
  gateway: Network,
  'openai-compatible': PlugZap,
}

function blankEditor(template: ProviderTemplate): EditorState {
  return {
    kind: template.kind,
    name: template.name,
    baseURL: template.baseURL,
    apiKey: '',
    clearApiKey: false,
    modelsText: template.suggestedModels.map((m) => m.id).join('\n'),
    activeModelId: template.suggestedModels[0]?.id || '',
    temperature: 0.3,
    maxTokens: 4096,
  }
}

export default function ProviderPanel({ notify, onChanged }: Props) {
  const [providers, setProviders] = useState<ProviderProfile[]>([])
  const [templates, setTemplates] = useState<ProviderTemplate[]>([])
  const [activeId, setActiveId] = useState<string | undefined>()
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<ProviderProfile | null>(null)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [fetching, setFetching] = useState(false)
  const [health, setHealth] = useState<Record<string, ProviderHealth>>({})

  const refresh = async () => {
    const [list, active, tpls] = await Promise.all([
      window.desktop.listProviders(),
      window.desktop.activeProvider(),
      window.desktop.providerTemplates(),
    ])
    setProviders(list)
    setActiveId(active?.id)
    setTemplates(tpls)
    onChanged(list, active?.id)
  }

  useEffect(() => {
    let mounted = true
    void (async () => {
      const [list, active, tpls] = await Promise.all([
        window.desktop.listProviders(),
        window.desktop.activeProvider(),
        window.desktop.providerTemplates(),
      ])
      if (!mounted) return
      setProviders(list)
      setActiveId(active?.id)
      setTemplates(tpls)
      onChanged(list, active?.id)
    })()
    return () => { mounted = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const templateOf = (kind: ProviderTemplate['kind']) => templates.find((t) => t.kind === kind) || templates[0]

  const startCreate = (template: ProviderTemplate) => setEditor(blankEditor(template))

  const startEdit = (profile: ProviderProfile) => setEditor({
    editingId: profile.id,
    kind: profile.kind,
    name: profile.name,
    baseURL: profile.baseURL,
    apiKey: '',
    clearApiKey: false,
    modelsText: profile.models.map((m) => m.id).join('\n'),
    activeModelId: profile.activeModelId || profile.models[0]?.id || '',
    temperature: profile.temperature,
    maxTokens: profile.maxTokens,
  })

  const parseModels = (text: string): ProviderModel[] => text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((id) => ({ id, label: id, supportsToolCalls: true }))

  const buildDraft = (state: EditorState): ProviderDraft => ({
    id: state.editingId,
    name: state.name.trim(),
    kind: state.kind,
    baseURL: state.baseURL.trim(),
    apiKey: state.apiKey.trim() || undefined,
    clearApiKey: state.clearApiKey,
    models: parseModels(state.modelsText),
    activeModelId: state.activeModelId || parseModels(state.modelsText)[0]?.id,
    temperature: state.temperature,
    maxTokens: state.maxTokens,
  })

  const validate = (state: EditorState): string | null => {
    if (!state.name.trim()) return '请填写服务名称'
    if (!/^https?:\/\//.test(state.baseURL.trim())) return '服务地址需以 http:// 或 https:// 开头'
    const models = parseModels(state.modelsText)
    if (!models.length) return '至少填写一个模型名'
    const needKey = !isKeylessAllowed(state.kind, state.baseURL)
    const existing = state.editingId ? providers.find((p) => p.id === state.editingId) : undefined
    const hasUsableKey = Boolean(existing?.hasApiKey && !existing.keyInvalid)
    const willHaveKey = state.clearApiKey ? false : (state.apiKey.trim() ? true : hasUsableKey)
    if (needKey && existing?.keyInvalid && !state.apiKey.trim() && !state.clearApiKey) return '已保存的 API Key 无法解密，请重新填写'
    if (needKey && !willHaveKey) return '该云端服务需要 API Key，请填写（本地 Ollama / 本机网关可留空）'
    return null
  }

  const runTest = async (state: EditorState) => {
    const error = validate(state)
    if (error) { notify(error, true); return }
    const models = parseModels(state.modelsText)
    setTesting(true)
    try {
      const result = await window.desktop.testProvider({
        name: state.name,
        kind: state.kind,
        baseURL: state.baseURL.trim(),
        model: state.activeModelId || models[0].id,
        apiKey: state.apiKey.trim() || undefined,
      })
      notify(result.success ? `连通性正常 · 延迟 ${result.latency}ms` : (result.message || '连接失败'), !result.success)
    } catch (e) {
      notify(String(e), true)
    } finally { setTesting(false) }
  }

  const save = async () => {
    if (!editor) return
    const error = validate(editor)
    if (error) { notify(error, true); return }
    setSaving(true)
    try {
      const draft = buildDraft(editor)
      const saved = editor.editingId
        ? await window.desktop.updateProvider(editor.editingId, draft)
        : await window.desktop.createProvider(draft)
      const currentActive = await window.desktop.activeProvider()
      if (!currentActive) await window.desktop.setActiveProvider(saved.id)
      setEditor(null)
      notify('模型服务已保存')
      await refresh()
    } catch (e) {
      notify(String(e), true)
    } finally { setSaving(false) }
  }

  const remove = async (profile: ProviderProfile) => {
    try {
      const result = await window.desktop.deleteProvider(profile.id)
      setProviders(result.providers)
      setActiveId(result.active?.id)
      onChanged(result.providers, result.active?.id)
      setConfirmDelete(null)
      notify('模型服务已删除')
    } catch (e) { notify(String(e), true) }
  }

  const activate = async (profile: ProviderProfile) => {
    try {
      await window.desktop.setActiveProvider(profile.id)
      setActiveId(profile.id)
      notify(`已切换到「${profile.name}」`)
      await refresh()
    } catch (e) { notify(String(e), true) }
  }

  const fetchModels = async () => {
    if (!editor) return
    setFetching(true)
    try {
      const result = await window.desktop.fetchProviderModels({ baseURL: editor.baseURL.trim(), apiKey: editor.apiKey.trim() || undefined })
      if (result.supported && result.models.length) {
        const ids = result.models.map((m) => m.id)
        setEditor({ ...editor, modelsText: ids.join('\n'), activeModelId: ids[0] })
        notify(`已拉取 ${ids.length} 个模型`)
      } else {
        notify(result.message || '该服务不支持模型清单接口，请手动填写模型名', true)
      }
    } catch (e) {
      notify(String(e), true)
    } finally { setFetching(false) }
  }

  const probe = async (profile: ProviderProfile) => {
    try {
      const result = await window.desktop.probeProvider(profile.id)
      setHealth((current) => ({ ...current, [profile.id]: result }))
      notify(result.ok ? `「${profile.name}」可用 · ${result.latencyMs}ms` : `「${profile.name}」不可用：${result.message}`, !result.ok)
    } catch (e) { notify(String(e), true) }
  }

  const EditorIcon = editor ? KIND_ICON[editor.kind] : Bot
  const editorTemplate = editor ? templateOf(editor.kind) : undefined
  const modelCount = editor ? parseModels(editor.modelsText).length : 0
  const editingKeyInvalid = Boolean(editor?.editingId && providers.find((profile) => profile.id === editor.editingId)?.keyInvalid)

  return <div className="provider-panel">
    <div className="provider-panel-header">
      <h2>模型服务</h2>
      <p>配置阿里云百炼、火山方舟、DeepSeek、腾讯云、Kimi、智谱、MiniMax、百度千帆、华为云、小米、本地 Ollama 或自托管网关。Key 经系统密钥箱加密保存在本机，无后台也能独立运行。</p>
    </div>

    {providers.some((profile) => profile.keyInvalid) && <div className="provider-key-warning" role="alert">
      <CircleAlert size={18} />
      <div>
        <strong>检测到 {providers.filter((profile) => profile.keyInvalid).length} 个模型服务的 API Key 已失效</strong>
        <p>常见于未签名预览版更新后签名变化，或{keyStoreName()}发生变化。已保存的密文无法解密，请重新填写 API Key；未失效的服务不受影响。</p>
        <div className="provider-key-warning-actions">
          {providers.filter((profile) => profile.keyInvalid).map((profile) => <button key={profile.id} className="secondary-button small" onClick={() => startEdit(profile)}>重新填写「{profile.name}」</button>)}
        </div>
      </div>
    </div>}

    <div className="provider-template-grid">
      {templates.map((tpl) => {
        const Icon = KIND_ICON[tpl.kind]
        return <button type="button" className={`provider-template-card tpl-${tpl.kind}`} key={tpl.kind} onClick={() => startCreate(tpl)}>
          <span className="provider-template-icon"><Icon size={19} /></span>
          <strong>{tpl.name}</strong>
          <small className={tpl.requiresApiKey ? 'needs-key' : 'keyless'}>{tpl.requiresApiKey ? '需要 API Key' : '可免 Key'}</small>
        </button>
      })}
    </div>

    <div className="provider-list">
      {providers.length === 0 && <div className="provider-empty">尚未配置模型服务。点击上方卡片添加一个，即可开始对话。</div>}
      {providers.map((profile) => {
        const h = health[profile.id]
        const isActive = profile.id === activeId
        const Icon = KIND_ICON[profile.kind]
        return <div className={`provider-item ${isActive ? 'active' : ''}`} key={profile.id}>
          <div className="provider-item-main">
            <div className="provider-item-title">
              <span className="provider-template-icon tpl-icon-sm" style={{ width: 30, height: 30 }}><Icon size={15} /></span>
              <strong>{profile.name}</strong>
              {isActive && <span className="provider-active-badge"><Check size={11} />使用中</span>}
              <span className="provider-kind">{profile.kind}</span>
              {profile.keyInvalid
                ? <span className="key-badge key-invalid"><CircleAlert size={10} />Key 已失效</span>
                : profile.hasApiKey
                  ? <span className="key-badge"><KeyRound size={10} />Key 已保存</span>
                  : <span className="key-badge keyless">免 Key</span>}
            </div>
            <code className="provider-baseurl">{profile.baseURL}</code>
            <div className="provider-models">{profile.models.map((m) => (
              <button key={m.id} className={`provider-model-chip ${m.id === (profile.activeModelId || profile.models[0]?.id) ? 'selected' : ''}`} onClick={() => { void window.desktop.setActiveModel(profile.id, m.id).then(refresh) }}>{m.id}</button>
            ))}</div>
            {h && <small className={`provider-health ${h.ok ? 'ok' : 'bad'}`}>{h.ok ? `可用 · ${h.latencyMs}ms` : `不可用：${h.message}`}</small>}
          </div>
          <div className="provider-item-actions">
            {!isActive && <button className="secondary-button small" onClick={() => void activate(profile)}>设为使用</button>}
            <button className="secondary-button small" onClick={() => void probe(profile)}><PlugZap size={13} />检测</button>
            <button className="secondary-button small" onClick={() => startEdit(profile)}>编辑</button>
            <button className="icon-button danger" title="删除" onClick={() => setConfirmDelete(profile)}><Trash2 size={15} /></button>
          </div>
        </div>
      })}
    </div>

    {editor && (
      <Modal
        wide
        className="provider-editor-modal"
        title={editor.editingId ? '编辑模型服务' : `新增 · ${editorTemplate?.name || '模型服务'}`}
        subtitle="填写 OpenAI 兼容端点；API Key 仅保存在本机密钥箱，不会上传。"
        onClose={() => setEditor(null)}
      >
        <div className="provider-editor">
          <section className="provider-editor-section">
            <header className="provider-editor-section-head">
              <span className="provider-editor-section-icon"><Server size={15} /></span>
              <div><h3>服务信息</h3><p>用于区分不同服务商，并指向兼容 OpenAI 的接口地址。</p></div>
            </header>
            <div className="provider-editor-grid">
              <div className="form-field">
                <label htmlFor="provider-name">服务名称</label>
                <input id="provider-name" value={editor.name} onChange={(e) => setEditor({ ...editor, name: e.target.value })} placeholder="我的百炼" />
              </div>
              <div className="form-field">
                <label>服务类型</label>
                <div className="provider-kind-pill"><EditorIcon size={14} /><span>{editorTemplate?.name || '自定义服务'}</span></div>
              </div>
            </div>
            <div className="form-field">
              <label htmlFor="provider-baseurl">接口地址（Base URL）</label>
              <input id="provider-baseurl" value={editor.baseURL} onChange={(e) => setEditor({ ...editor, baseURL: e.target.value })} placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1" />
              <small className="provider-field-hint">以 http:// 或 https:// 开头，通常以 /v1 结尾；填写到接口根路径，不要带具体模型名。</small>
            </div>
          </section>

          <section className="provider-editor-section">
            <header className="provider-editor-section-head">
              <span className="provider-editor-section-icon"><KeyRound size={15} /></span>
              <div><h3>身份验证</h3><p>密钥只写入系统密钥箱，界面与日志中不会出现明文。</p></div>
            </header>
            <div className="form-field">
              <label htmlFor="provider-apikey">API Key {editor.editingId && !editor.clearApiKey && <span className={`saved-label ${editingKeyInvalid ? 'clearing' : ''}`}>{editingKeyInvalid ? '已失效，请重新填写' : '已保存，留空则不修改'}</span>}{editor.clearApiKey && <span className="saved-label clearing">保存后清除</span>}</label>
              <div className="secret-input">
                <KeyRound size={15} />
                <input id="provider-apikey" type="password" autoComplete="off" value={editor.apiKey} onChange={(e) => setEditor({ ...editor, apiKey: e.target.value, clearApiKey: false })} placeholder={isKeylessAllowed(editor.kind, editor.baseURL) ? '本地服务可留空' : 'sk-...'} />
                {editor.editingId && <button type="button" title="清除已保存 Key" aria-label="清除已保存 Key" onClick={() => setEditor({ ...editor, clearApiKey: true, apiKey: '' })}><X size={14} /></button>}
              </div>
              <div className="provider-field-foot">
                {editorTemplate?.docsUrl ? <a className="docs-link" href={editorTemplate.docsUrl} target="_blank" rel="noreferrer"><ExternalLink size={11} />如何获取 API Key？</a> : <span />}
                <span>{isKeylessAllowed(editor.kind, editor.baseURL) ? '本机服务无需密钥' : '密钥保存在系统密钥箱'}</span>
              </div>
            </div>
          </section>

          <section className="provider-editor-section">
            <header className="provider-editor-section-head">
              <span className="provider-editor-section-icon"><Boxes size={15} /></span>
              <div><h3>可用模型</h3><p>每行填写一个模型名或接入点 ID，至少填写一个。</p></div>
            </header>
            <div className="form-field">
              <label htmlFor="provider-models">模型名 / 接入点 ID <span className="provider-count">{modelCount} 个</span></label>
              <textarea id="provider-models" rows={4} value={editor.modelsText} onChange={(e) => setEditor({ ...editor, modelsText: e.target.value })} placeholder={'qwen-plus\nqwen-max'} />
              <div className="provider-fetch-row">
                <button type="button" className="secondary-button small" disabled={fetching} onClick={() => void fetchModels()}>{fetching ? <LoaderCircle size={13} className="spin" /> : <RefreshCw size={13} />}拉取模型清单</button>
                <small>不支持 /models 接口的服务请手动填写</small>
              </div>
            </div>
            <div className="form-field">
              <label htmlFor="provider-active-model">默认使用模型</label>
              <select id="provider-active-model" value={editor.activeModelId} disabled={!modelCount} onChange={(e) => setEditor({ ...editor, activeModelId: e.target.value })}>
                {modelCount ? parseModels(editor.modelsText).map((m) => <option key={m.id} value={m.id}>{m.label}</option>) : <option value="">请先填写模型名</option>}
              </select>
              <small className="provider-field-hint">对话与 Agent 默认调用该模型，也可以在输入框的模型菜单中临时切换。</small>
            </div>
          </section>

          <section className="provider-editor-section">
            <header className="provider-editor-section-head">
              <span className="provider-editor-section-icon"><SlidersHorizontal size={15} /></span>
              <div><h3>生成参数</h3><p>控制回复的随机程度与长度上限，保持默认即可满足大多数任务。</p></div>
            </header>
            <div className="provider-param-grid">
              <div className="provider-param">
                <div className="provider-param-head"><label htmlFor="provider-temperature">temperature</label><output htmlFor="provider-temperature">{editor.temperature.toFixed(1)}</output></div>
                <input id="provider-temperature" type="range" min="0" max="2" step="0.1" value={editor.temperature} onChange={(e) => setEditor({ ...editor, temperature: Number(e.target.value) })} />
                <small className="provider-field-hint">越低越稳定、越高越发散；办公任务建议 0.2–0.5。</small>
              </div>
              <div className="form-field">
                <label htmlFor="provider-maxtokens">max_tokens</label>
                <input id="provider-maxtokens" type="number" min="1" value={editor.maxTokens} onChange={(e) => setEditor({ ...editor, maxTokens: Number(e.target.value) })} />
                <small className="provider-field-hint">单次回复的 token 上限，常见 2048–8192。</small>
              </div>
            </div>
          </section>

          {editorTemplate?.help && <p className="provider-template-help"><Sparkles size={13} /><span>{editorTemplate.help}</span></p>}

          <div className="provider-editor-actions">
            <button className="secondary-button" disabled={testing} onClick={() => void runTest(editor)}>{testing ? <LoaderCircle size={15} className="spin" /> : <PlugZap size={15} />}测试连接</button>
            <div>
              <button className="secondary-button" onClick={() => setEditor(null)}>取消</button>
              <button className="primary-button" disabled={saving} onClick={() => void save()}>{saving ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />}保存</button>
            </div>
          </div>
        </div>
      </Modal>
    )}

    {confirmDelete && (
      <Modal title="删除模型服务" onClose={() => setConfirmDelete(null)}>
        <div className="provider-confirm-body">
          <p>确定删除模型服务「<strong style={{ color: 'var(--text-strong)' }}>{confirmDelete.name}</strong>」？本地保存的 API Key 也会一并清除，该操作不可撤销。</p>
          <div className="provider-confirm-actions">
            <button className="secondary-button" onClick={() => setConfirmDelete(null)}>取消</button>
            <button className="danger-button" onClick={() => void remove(confirmDelete)}><Trash2 size={15} />确认删除</button>
          </div>
        </div>
      </Modal>
    )}
  </div>
}
