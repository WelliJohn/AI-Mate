/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useId, useMemo, useState } from 'react'
import { LoaderCircle, RefreshCw } from 'lucide-react'
import type { ModelListOption, ModelListResult } from '@shared/types'

interface Props {
  id: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  builtins?: string[]
  onFetch: () => Promise<ModelListResult>
}

/**
 * 模型 ID 输入控件：既能手动填写，也能点击拉取厂商清单后选择。
 * 使用原生 datalist，保证用户输入不受选项限制，同时提供自动补全。
 */
export function ModelIdPicker({ id, value, onChange, placeholder, builtins = [], onFetch }: Props) {
  const listId = useId()
  const [options, setOptions] = useState<ModelListOption[]>(() => builtins.map((model) => ({ id: model })))
  const [loading, setLoading] = useState(false)
  const [source, setSource] = useState<'builtin' | 'remote' | null>(null)
  const [message, setMessage] = useState('可手动填写模型 ID，也可拉取账号可用模型')

  const optionList = useMemo(() => {
    const merged = [...options]
    const current = value.trim()
    if (current && !merged.some((item) => item.id === current)) merged.unshift({ id: current })
    return merged
  }, [options, value])

  const fetchModels = async () => {
    if (loading) return
    setLoading(true)
    try {
      const result = await onFetch()
      setOptions(result.models.length ? result.models : builtins.map((model) => ({ id: model })))
      setSource(result.source)
      setMessage(`${result.message}（${result.models.length || builtins.length} 个候选）`)
    } catch (error) {
      setSource('builtin')
      setOptions(builtins.map((model) => ({ id: model })))
      setMessage(String(error))
    } finally {
      setLoading(false)
    }
  }

  return <div className="model-id-picker">
    <div className="model-id-input-row">
      <input
        id={id}
        list={listId}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
      />
      <datalist id={listId}>
        {optionList.map((item) => <option key={item.id} value={item.id}>
          {[item.label, item.note].filter(Boolean).join(' · ')}
        </option>)}
      </datalist>
      <button type="button" className="secondary-button small" disabled={loading} onClick={() => void fetchModels()}>
        {loading ? <LoaderCircle size={13} className="spin" /> : <RefreshCw size={13} />}拉取模型
      </button>
    </div>
    <small className={`provider-field-hint model-id-hint ${source === 'remote' ? 'remote' : ''}`}>
      {source === 'remote' ? '✓ ' : ''}{message}
    </small>
  </div>
}
