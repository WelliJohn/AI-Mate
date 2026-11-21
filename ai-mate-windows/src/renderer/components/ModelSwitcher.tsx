import { useEffect, useRef, useState } from 'react'
import { Bot, Check, ChevronDown, LoaderCircle } from 'lucide-react'
import type { AiMateModel } from '@shared/types'

interface Props {
  models: AiMateModel[]
  currentModel: string
  running: boolean
  onChange: (model: AiMateModel) => Promise<void>
  onSync: () => Promise<void>
  onOpen: () => void
}

export default function ModelSwitcher({ models, currentModel, running, onChange, onSync, onOpen }: Props) {
  const [open, setOpen] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const availableModels = models.filter((model) => model.status === 0)
  const selected = availableModels.find((model) => model.modelName === currentModel)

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

  const synchronize = async () => {
    setRefreshing(true)
    try { await onSync() }
    catch {
      // App displays the synchronization error; cached models remain visible.
    } finally { setRefreshing(false) }
  }

  const toggle = () => {
    if (open) {
      setOpen(false)
      return
    }
    onOpen()
    setOpen(true)
    void synchronize()
  }

  const choose = async (model: AiMateModel) => {
    if (running || switching || refreshing) return
    if (model.modelName === currentModel) {
      setOpen(false)
      return
    }
    setSwitching(true)
    try {
      await onChange(model)
      setOpen(false)
    } catch {
      // App displays the persistence error; keep the menu open for another choice.
    } finally {
      setSwitching(false)
    }
  }

  return <div className="composer-model-switcher" ref={rootRef}>
    {open && <div className="composer-model-menu" role="menu" aria-label="支持的模型列表" aria-busy={refreshing}>
      <div className="composer-model-menu-header"><strong>选择模型</strong><span>{refreshing ? <><LoaderCircle size={11} className="spin" /> 正在更新</> : `${availableModels.length} 个可用`}</span></div>
      <div className="composer-model-options">
        {availableModels.map((model) => <button type="button" role="menuitemradio" aria-checked={model.modelName === currentModel} data-model-name={model.modelName} className={`composer-model-option ${model.modelName === currentModel ? 'selected' : ''}`} key={model.modelId} disabled={switching || refreshing} onClick={() => void choose(model)}>
          <span className="composer-model-option-icon"><Bot size={15} /></span>
          <span className="composer-model-option-copy"><strong>{model.displayName}</strong><small>{model.modelName}</small><small>{model.freeFlag === 1 ? '免费' : `输入 ${model.inputPrice} · 输出 ${model.outputPrice} 积分 / 1K Token`}{model.visionFlag === 1 ? ' · 支持图片理解' : ''}</small></span>
          {model.modelName === currentModel && <Check className="composer-model-check" size={16} />}
        </button>)}
        {!availableModels.length && <div className="composer-model-empty">当前账号暂无可用模型，请联系管理员或产品顾问</div>}
      </div>
      <p className="composer-model-menu-note">选择适合当前任务的模型，下次继续沿用</p>
    </div>}
    <button type="button" className={`composer-model-button ${open ? 'active' : ''}`} aria-label="切换模型" aria-haspopup="menu" aria-expanded={open} data-model-name={currentModel} disabled={running || switching || !availableModels.length} title={running ? '任务运行中，完成后可切换模型' : `当前模型：${selected?.displayName || currentModel}，点击切换`} onClick={toggle}>
      {switching ? <LoaderCircle size={14} className="spin" /> : <Bot size={14} />}
      <span>{selected?.displayName || currentModel || '选择模型'}</span>
      <ChevronDown size={13} className={open ? 'is-open' : ''} />
    </button>
  </div>
}
