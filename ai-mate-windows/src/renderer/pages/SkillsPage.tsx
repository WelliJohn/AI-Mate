import { useEffect, useMemo, useState } from 'react'
import { Blocks, FolderUp, Import, LoaderCircle, RefreshCw, ShieldCheck, Sparkles, Store } from 'lucide-react'
import type { SkillDefinition, SkillHubUpdateCheckResult, SkillHubUpdateInfo } from '@shared/types'
import { PageHeader } from '../components/ui'
import LocalSkillsPanel from '../components/skills/LocalSkillsPanel'
import SkillHubPanel from '../components/skills/SkillHubPanel'

interface Props {
  skills: SkillDefinition[]
  updates: SkillHubUpdateInfo[]
  onUpdatesChange: (updates: SkillHubUpdateInfo[]) => void
  onCheckUpdates: (manual?: boolean) => Promise<SkillHubUpdateCheckResult | null>
  onChange: (skills: SkillDefinition[]) => void
  notify: (message: string, error?: boolean) => void
}

type TabId = 'builtin' | 'hub' | 'custom'

const tabs: Array<{ id: TabId; name: string; icon: typeof Blocks; hint: string }> = [
  { id: 'builtin', name: '系统内嵌', icon: ShieldCheck, hint: '随应用内置，仅可启用或停用，不可删除' },
  { id: 'hub', name: 'SkillHub 市场', icon: Store, hint: '来自 skillhub.cn 的公开技能，按需安装' },
  { id: 'custom', name: '自定义', icon: Blocks, hint: '本地导入或从 SkillHub 安装的技能，可自由管理' },
]

export default function SkillsPage({ skills, updates, onUpdatesChange, onCheckUpdates, onChange, notify }: Props) {
  const [tab, setTab] = useState<TabId>('builtin')
  const [checking, setChecking] = useState(false)
  const [updating, setUpdating] = useState<string[]>([])
  const builtin = useMemo(() => skills.filter((skill) => skill.builtin), [skills])
  const custom = useMemo(() => skills.filter((skill) => !skill.builtin), [skills])
  const active = tabs.find((item) => item.id === tab)!
  useEffect(() => { void onCheckUpdates() }, [onCheckUpdates])
  const check = async () => {
    setChecking(true)
    await onCheckUpdates(true)
    setChecking(false)
  }
  const update = async (slugs: string[]) => {
    const pending = slugs.filter((slug) => !updating.includes(slug))
    if (!pending.length) return
    setUpdating((current) => [...new Set([...current, ...pending])])
    const succeeded: string[] = []
    const failed: string[] = []
    for (const slug of pending) {
      try {
        onChange(await window.desktop.updateSkillHubSkill(slug))
        succeeded.push(slug)
      } catch {
        failed.push(slug)
      }
    }
    setUpdating((current) => current.filter((slug) => !pending.includes(slug)))
    onUpdatesChange(updates.filter((item) => !succeeded.includes(item.slug)))
    if (failed.length) notify(`${succeeded.length} 项更新成功，${failed.length} 项更新失败，已保留旧版本`, true)
    else notify(`已更新 ${succeeded.length} 项 SkillHub 技能`)
  }
  return <div className="page-container">
    <PageHeader eyebrow="CAPABILITIES" title="技能中心" description="管理系统内置能力，或从 SkillHub 市场和本地文件扩展你的 Agent 技能。" action={tab === 'custom' ? <ImportActions onChange={onChange} notify={notify} /> : undefined} />
    <div className="skill-tabs" role="tablist">
      {tabs.map((item) => {
        const Icon = item.icon
        const count = item.id === 'builtin' ? builtin.length : item.id === 'custom' ? custom.length : undefined
        return <button key={item.id} role="tab" aria-selected={tab === item.id} className={`skill-tab ${tab === item.id ? 'active' : ''}`} onClick={() => setTab(item.id)}>
          <Icon size={16} /><span>{item.name}</span>{count !== undefined && <em>{count}</em>}
        </button>
      })}
    </div>
    <p className="skill-tab-hint"><Sparkles size={13} />{active.hint}</p>
    {(tab === 'hub' || tab === 'custom') && <div className="skill-update-bar"><span>{updates.length ? `发现 ${updates.length} 项 SkillHub 技能更新` : 'SkillHub 技能持续同步'}</span><div><button className="secondary-button small" disabled={checking || Boolean(updating.length)} onClick={() => void check()}>{checking ? <LoaderCircle size={13} className="spin" /> : <RefreshCw size={13} />}{checking ? '检查中…' : '检查更新'}</button>{updates.length > 0 && <button className="primary-button" disabled={Boolean(updating.length)} onClick={() => void update(updates.map((item) => item.slug))}>{updating.length ? <LoaderCircle size={13} className="spin" /> : <RefreshCw size={13} />}{updating.length ? '更新中…' : `全部更新 (${updates.length})`}</button>}</div></div>}
    {tab === 'builtin' && <LocalSkillsPanel skills={builtin} builtinOnly onChange={onChange} notify={notify} />}
    {tab === 'custom' && <LocalSkillsPanel skills={custom} updates={updates} updating={updating} onUpdate={update} onChange={onChange} notify={notify} />}
    {tab === 'hub' && <SkillHubPanel installed={skills} updates={updates} updating={updating} onUpdate={update} onChange={onChange} notify={notify} />}
  </div>
}

function ImportActions({ onChange, notify }: { onChange: (skills: SkillDefinition[]) => void; notify: (message: string, error?: boolean) => void }) {
  const [importing, setImporting] = useState<'file' | 'folder' | null>(null)
  const importSkill = async (directory: boolean) => {
    setImporting(directory ? 'folder' : 'file')
    try {
      const skill = await window.desktop.importSkill(directory)
      if (skill) {
        const bootstrap = await window.desktop.getBootstrap()
        onChange(bootstrap.skills)
        notify(`技能「${skill.name}」已导入并启用`)
      }
    } catch (error) { notify(String(error), true) }
    finally { setImporting(null) }
  }
  return <div className="header-actions">
    <button className="secondary-button" disabled={Boolean(importing)} onClick={() => void importSkill(true)}><FolderUp size={17} />{importing === 'folder' ? '导入中…' : '导入文件夹'}</button>
    <button className="primary-button" disabled={Boolean(importing)} onClick={() => void importSkill(false)}><Import size={17} />{importing === 'file' ? '导入中…' : '导入文件'}</button>
  </div>
}
