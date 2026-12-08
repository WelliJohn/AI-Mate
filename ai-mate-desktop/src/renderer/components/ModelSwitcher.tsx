/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useEffect, useRef, useState } from 'react'
import { Bot, Check, ChevronDown, LoaderCircle, PlugZap, Settings2 } from 'lucide-react'
import type { ProviderProfile } from '@shared/types'

interface Props {
  providers: ProviderProfile[]
  /** 形如 `${providerId}::${modelId}` 的当前选中，或空串。 */
  current: string
  running: boolean
  /** 切换某个 provider 下的模型。 */
  onChange: (providerId: string, modelId: string) => Promise<void>
  /** 打开模型服务设置（无 provider 或要管理时）。 */
  onOpenSettings: () => void
  notify: (message: string, error?: boolean) => void
}

function keyOf(providerId: string, modelId: string): string {
  return `${providerId}::${modelId}`
}

const KIND_COLOR: Record<string, string> = {
  dashscope: '#3b82c4',
  volcengine: '#d9633a',
  deepseek: '#4a7bd1',
  tencent: '#0052d9',
  moonshot: '#0f172a',
  zhipu: '#1677ff',
  minimax: '#7c3aed',
  qianfan: '#2932e1',
  huaweicloud: '#c7000b',
  xiaomi: '#f06400',
  ollama: '#2f9e77',
  gateway: '#6c5ce7',
  'openai-compatible': '#8a8296',
}

export default function ModelSwitcher({ providers, current, running, onChange, onOpenSettings, notify }: Props) {
  const [open, setOpen] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [testing, setTesting] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  const activeProvider = providers.find((p) => p.activeModelId && current.startsWith(`${p.id}::`)) || providers[0]
  const activeModelId = activeProvider?.activeModelId || activeProvider?.models[0]?.id || ''
  const activeLabel = activeProvider?.models.find((m) => m.id === activeModelId)?.label || activeModelId

  useEffect(() => {
    if (running) setOpen(false)
  }, [running])

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeEscape)
    }
  }, [open])

  const testCurrentModel = async () => {
    if (testing || running || !activeProvider) return
    setTesting(true)
    try {
      const result = await window.desktop.testCurrentModel()
      if (result.success) notify(`模型连通性正常 · 延迟 ${result.latency}ms`)
      else notify(result.message || '模型连通性检测失败', true)
    } catch (error) {
      notify(String(error), true)
    } finally {
      setTesting(false)
    }
  }

  const choose = async (providerId: string, modelId: string) => {
    if (running || switching) return
    if (keyOf(providerId, modelId) === current) {
      setOpen(false)
      return
    }
    setSwitching(true)
    try {
      await onChange(providerId, modelId)
      setOpen(false)
    } catch (error) {
      notify(String(error), true)
    } finally {
      setSwitching(false)
    }
  }

  const totalModels = providers.reduce((sum, p) => sum + p.models.length, 0)

  return <div className="composer-model-switcher" ref={rootRef}>
    {open && <div className="composer-model-menu" role="menu" aria-label="模型服务列表">
      <div className="composer-model-menu-header"><strong>选择模型</strong><span>{totalModels} 个可用</span></div>
      <div className="composer-model-options">
        {providers.length === 0 && <div className="composer-model-empty">尚未配置模型服务<br /><button type="button" className="secondary-button small" style={{ marginTop: 10 }} onClick={() => { setOpen(false); onOpenSettings() }}><Settings2 size={13} />去配置模型服务</button></div>}
        {providers.map((provider) => (
          <div className="composer-model-group" key={provider.id}>
            <div className="composer-model-group-name">
              <span className="composer-model-kind-dot" style={{ background: KIND_COLOR[provider.kind] || '#6c5ce7' }} />
              {provider.name}{!provider.hasApiKey && provider.kind !== 'ollama' && <small className="keyless-hint">未配置 Key</small>}
            </div>
            {provider.models.map((model) => {
              const value = keyOf(provider.id, model.id)
              return <button type="button" role="menuitemradio" aria-checked={value === current} data-model-name={model.id} className={`composer-model-option ${value === current ? 'selected' : ''}`} key={value} disabled={switching || running} onClick={() => void choose(provider.id, model.id)}>
              <span className="composer-model-option-icon"><Bot size={15} /></span>
              <span className="composer-model-option-copy"><strong>{model.label}</strong><small>{provider.name}</small>{model.supportsVision ? <small>支持图片理解</small> : null}</span>
              {value === current && <Check className="composer-model-check" size={16} />}
            </button>
            })}
          </div>
        ))}
      </div>
      <button type="button" className="composer-model-test" disabled={testing || running || !activeProvider} onClick={() => void testCurrentModel()}>
        {testing ? <LoaderCircle size={13} className="spin" /> : <PlugZap size={13} />}
        <span>{testing ? '正在检测连通性…' : '检测当前模型连通性'}</span>
      </button>
      <button type="button" className="composer-model-manage" onClick={() => { setOpen(false); onOpenSettings() }}>
        <Settings2 size={13} /><span>管理模型服务</span>
      </button>
      <p className="composer-model-menu-note">模型与 API Key 均保存在本机，切换后立即生效</p>
    </div>}
    <button type="button" className={`composer-model-button ${open ? 'active' : ''}`} aria-label="切换模型" aria-haspopup="menu" aria-expanded={open} data-model-name={activeModelId} disabled={running || switching} title={activeProvider ? `当前：${activeProvider.name} / ${activeLabel}` : '未配置模型服务'} onClick={() => setOpen((v) => !v)}>
      {switching ? <LoaderCircle size={14} className="spin" /> : <Bot size={14} />}
      <span>{activeLabel || '选择模型'}</span>
      <ChevronDown size={13} className={open ? 'is-open' : ''} />
    </button>
  </div>
}
