/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useMemo, useState } from 'react'
import { Blocks, FolderUp, Import } from 'lucide-react'
import type { SkillDefinition } from '@shared/types'
import { PageHeader } from '../components/ui'
import LocalSkillsPanel from '../components/skills/LocalSkillsPanel'
import ExternalSkillHub from '../components/skills/ExternalSkillHub'

interface Props {
  skills: SkillDefinition[]
  onChange: (skills: SkillDefinition[]) => void
  notify: (message: string, error?: boolean) => void
}

type TabId = 'builtin' | 'custom'

const tabs: Array<{ id: TabId; name: string; icon: typeof Blocks; hint: string }> = [
  { id: 'builtin', name: '系统内嵌', icon: Blocks, hint: '随应用内置，仅可启用或停用，不可删除' },
  { id: 'custom', name: '自定义', icon: Blocks, hint: '从本地文件或文件夹导入的技能，可自由管理；也可从下方外部开源目录下载后导入' },
]

export default function SkillsPage({ skills, onChange, notify }: Props) {
  const [tab, setTab] = useState<TabId>('builtin')
  const [importing, setImporting] = useState<'file' | 'folder' | null>(null)
  const builtin = useMemo(() => skills.filter((skill) => skill.builtin), [skills])
  const custom = useMemo(() => skills.filter((skill) => !skill.builtin), [skills])
  const active = tabs.find((item) => item.id === tab)!
  const list = tab === 'builtin' ? builtin : custom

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

  return <div className="page-container">
    <PageHeader eyebrow="CAPABILITIES" title="技能中心" description="管理系统内置能力，或从本地文件与外部开源目录扩展你的 Agent 技能。" action={tab === 'custom' ? <ImportActions importing={importing} onImport={importSkill} /> : undefined} />
    <div className="skill-tabs" role="tablist">
      {tabs.map((item) => {
        const Icon = item.icon
        const count = list.length
        return <button key={item.id} role="tab" aria-selected={tab === item.id} className={`skill-tab ${tab === item.id ? 'active' : ''}`} onClick={() => setTab(item.id)}>
          <Icon size={16} /><span>{item.name}</span><em>{count}</em>
        </button>
      })}
    </div>
    <p className="skill-tab-hint">{active.hint}</p>
    <LocalSkillsPanel skills={list} builtinOnly={tab === 'builtin'} onChange={onChange} notify={notify} />
    {tab === 'custom' && <ExternalSkillHub notify={notify} onImport={importSkill} importing={importing} />}
  </div>
}

function ImportActions({ importing, onImport }: { importing: 'file' | 'folder' | null; onImport: (directory: boolean) => void }) {
  return <div className="header-actions">
    <button className="secondary-button" disabled={Boolean(importing)} onClick={() => void onImport(true)}><FolderUp size={17} />{importing === 'folder' ? '导入中…' : '导入文件夹'}</button>
    <button className="primary-button" disabled={Boolean(importing)} onClick={() => void onImport(false)}><Import size={17} />{importing === 'file' ? '导入中…' : '导入文件'}</button>
  </div>
}
