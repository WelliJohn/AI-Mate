/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useMemo, useState } from 'react'
import { Braces, Blocks, CheckSquare2, FileStack, FileText, FolderUp, Layers3, LoaderCircle, RefreshCw, Search, ShieldCheck, Sparkles, Tags, Trash2 } from 'lucide-react'
import type { SkillDefinition, SkillHubUpdateInfo } from '@shared/types'
import { Modal, Toggle } from '../ui'
import { useConfirm } from '../ConfirmDialog'

interface Props {
  skills: SkillDefinition[]
  builtinOnly?: boolean
  updates?: SkillHubUpdateInfo[]
  updating?: string[]
  onUpdate?: (slugs: string[]) => Promise<void>
  onChange: (skills: SkillDefinition[]) => void
  notify: (message: string, error?: boolean) => void
}

const icons = { '办公效率': FileText, '文件处理': FileStack, '开发辅助': Braces, '分析研究': Search, '自定义': Blocks }

export default function LocalSkillsPanel({ skills, builtinOnly = false, updates = [], updating = [], onUpdate, onChange, notify }: Props) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [group, setGroup] = useState('all')
  const [selected, setSelected] = useState<string[]>([])
  const [detailId, setDetailId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [batchCategory, setBatchCategory] = useState('')
  const [batchGroup, setBatchGroup] = useState('')
  const [detailForm, setDetailForm] = useState({ customCategory: '', group: '' })
  const confirm = useConfirm()
  const categories = useMemo(() => [...new Set(skills.map((skill) => skill.customCategory || skill.category).filter(Boolean))].sort(), [skills])
  const groups = useMemo(() => [...new Set(skills.map((skill) => skill.group).filter((value): value is string => Boolean(value)))].sort(), [skills])
  const filtered = skills.filter((skill) => {
    const matchesQuery = `${skill.name}${skill.description}${skill.category}${skill.customCategory || ''}${skill.group || ''}`.toLowerCase().includes(query.toLowerCase())
    return matchesQuery && (category === 'all' || (skill.customCategory || skill.category) === category) && (group === 'all' || (skill.group || '') === group)
  })
  const detail = skills.find((skill) => skill.id === detailId) || null
  const detailUpdate = updates.find((item) => item.slug === detail?.hubSlug)
  const toggle = async (id: string, enabled: boolean) => {
    try { onChange(await window.desktop.toggleSkill(id, enabled)) }
    catch (error) { notify(String(error), true) }
  }
  const organize = async (ids: string[], organization: { customCategory?: string | null; group?: string | null }) => {
    setSaving(true)
    try {
      onChange(await window.desktop.organizeSkills(ids, organization))
      notify(`已整理 ${ids.length} 项技能`)
      return true
    } catch (error) { notify(String(error), true); return false }
    finally { setSaving(false) }
  }
  const remove = async (skill: SkillDefinition) => {
    if (skill.builtin) { notify('系统内嵌技能不可删除，仅可停用', true); return }
    const ok = await confirm({
      title: '删除这个技能？',
      message: `「${skill.name}」及其本地资源包会被删除。`,
      detail: '此操作不可撤销；系统内嵌技能不受影响。',
      confirmLabel: '删除技能',
      danger: true,
    })
    if (!ok) return
    setSaving(true)
    try {
      onChange(await window.desktop.deleteSkill(skill.id))
      setSelected((current) => current.filter((id) => id !== skill.id))
      setDetailId(null)
      notify(`技能「${skill.name}」已删除`)
    } catch (error) { notify(String(error), true) }
    finally { setSaving(false) }
  }
  const openDetail = (skill: SkillDefinition) => {
    setDetailId(skill.id)
    setDetailForm({ customCategory: skill.customCategory || '', group: skill.group || '' })
  }
  const toggleSelected = (id: string) => setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  return <div className="local-skills-panel">
    <div className="page-toolbar skill-toolbar">
      <div className="search-box"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索技能" /></div>
      <div className="skill-filters">
        <select aria-label="按分类筛选" value={category} onChange={(event) => setCategory(event.target.value)}><option value="all">全部分类</option>{categories.map((item) => <option key={item}>{item}</option>)}</select>
        <select aria-label="按分组筛选" value={group} onChange={(event) => setGroup(event.target.value)}><option value="all">全部分组</option>{groups.map((item) => <option key={item}>{item}</option>)}</select>
        <span>{skills.filter((skill) => skill.enabled).length} / {skills.length} 项已启用</span>
      </div>
    </div>
    {selected.length > 0 && <div className="skill-batch-bar">
      <strong><CheckSquare2 size={15} />已选 {selected.length} 项</strong>
      <div><Tags size={14} /><input list="skill-categories" value={batchCategory} onChange={(event) => setBatchCategory(event.target.value)} placeholder="输入新分类或选择已有分类" /><button disabled={saving || !batchCategory.trim()} onClick={() => void organize(selected, { customCategory: batchCategory })}>设置分类</button></div>
      <div><Layers3 size={14} /><input list="skill-groups" value={batchGroup} onChange={(event) => setBatchGroup(event.target.value)} placeholder="输入新分组或选择已有分组" /><button disabled={saving || !batchGroup.trim()} onClick={() => void organize(selected, { group: batchGroup })}>设置分组</button></div>
      <button className="skill-batch-clear" onClick={() => setSelected([])}>取消选择</button>
    </div>}
    <datalist id="skill-categories">{categories.map((item) => <option key={item} value={item} />)}</datalist>
    <datalist id="skill-groups">{groups.map((item) => <option key={item} value={item} />)}</datalist>
    {filtered.length ? <div className="skill-grid">{filtered.map((skill) => {
      const Icon = icons[skill.category] || Blocks
      const update = updates.find((item) => item.slug === skill.hubSlug)
      return <article className={`skill-card ${skill.enabled ? 'enabled' : ''}`} key={skill.id} tabIndex={0} onClick={() => openDetail(skill)} onKeyDown={(event) => { if (event.key === 'Enter') openDetail(skill) }}>
        <header>
          <div className="skill-card-heading"><button className={`skill-select ${selected.includes(skill.id) ? 'selected' : ''}`} aria-label={`${selected.includes(skill.id) ? '取消选择' : '选择'}${skill.name}`} onClick={(event) => { event.stopPropagation(); toggleSelected(skill.id) }}><CheckSquare2 size={15} /></button><div className={`skill-icon category-${skill.category}`}>{skill.iconUrl ? <img src={skill.iconUrl} alt="" loading="lazy" /> : <Icon size={23} />}</div></div>
          <div onClick={(event) => event.stopPropagation()}><Toggle checked={skill.enabled} label={`${skill.enabled ? '停用' : '启用'}${skill.name}`} onChange={(enabled) => void toggle(skill.id, enabled)} /></div>
        </header>
        <div className="skill-labels"><span>{skill.customCategory || skill.category}</span>{skill.group && <span>{skill.group}</span>}<span>v{skill.version}</span>{skill.builtin && <span><ShieldCheck size={11} />内置</span>}{skill.hubSlug && <span><Sparkles size={11} />SkillHub</span>}{update && <span className="skill-update-label">可更新 v{update.latestVersion}</span>}{skill.packageType === 'folder' && <span><FolderUp size={11} />资源包</span>}</div>
        <h3>{skill.name}</h3><p>{skill.description}</p>
        <div className="tool-list">{skill.tools.map((tool) => <code key={tool}>{tool}</code>)}</div>
        <footer><Sparkles size={14} /><span>{skill.enabled ? '新任务将自动组合此技能' : '启用后可参与技能组合'}</span><span className="skill-detail-link">查看明细</span></footer>
      </article>
    })}</div> : <div className="skill-empty">{builtinOnly ? '没有符合条件的内置技能。' : '还没有自定义技能，可从 SkillHub 市场安装，或导入本地技能文件。'}</div>}
    {!builtinOnly && <div className="info-banner"><Blocks size={20} /><div><strong>开放技能规范</strong><p>支持标准 SKILL.md、JSON Manifest 和完整技能文件夹，保留 references/scripts 资源；单文件上限 50MB，目录上限 500MB / 5000 个文件，脚本不会自动执行。</p></div></div>}
    {detail && <Modal title={detail.name} subtitle={`${detail.customCategory || detail.category}${detail.group ? ` · ${detail.group}` : ''} · v${detail.version}`} onClose={() => setDetailId(null)} wide>
      <div className="skill-detail">
        <section><h4>技能说明</h4><p>{detail.description}</p></section>
        <div className="skill-organize-fields"><div className="form-field"><label>自定义分类</label><input list="skill-categories" value={detailForm.customCategory} onChange={(event) => setDetailForm({ ...detailForm, customCategory: event.target.value })} placeholder="留空使用默认分类" /></div><div className="form-field"><label>技能分组</label><input list="skill-groups" value={detailForm.group} onChange={(event) => setDetailForm({ ...detailForm, group: event.target.value })} placeholder="为相似技能设置相同分组" /></div></div>
        <section><h4>可用工具</h4><div className="tool-list">{detail.tools.map((tool) => <code key={tool}>{tool}</code>)}</div></section>
        <section><h4>完整技能指令</h4><pre>{detail.prompt}</pre></section>
        {(detail.source || detail.license || detail.resourcesPath || detail.hubSlug) && <section className="skill-source"><h4>来源与资源</h4>{detail.hubSlug && <p>来源：SkillHub 市场（{detail.hubSlug}）</p>}{detail.license && <p>许可证：{detail.license}</p>}{detail.source && <p><a href={detail.source} target="_blank" rel="noreferrer">{detail.source}</a></p>}{detail.resourcesPath && <p title={detail.resourcesPath}>资源目录：{detail.resourcesPath}</p>}</section>}
        <div className="modal-actions">
          {detailUpdate && detail.hubSlug && <button className="secondary-button" disabled={updating.includes(detail.hubSlug)} onClick={() => void onUpdate?.([detail.hubSlug!])}>{updating.includes(detail.hubSlug) ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}{updating.includes(detail.hubSlug) ? '更新中…' : `更新至 v${detailUpdate.latestVersion}`}</button>}
          {!detail.builtin && <button className="skill-delete-button" disabled={saving} onClick={() => void remove(detail)}><Trash2 size={14} />删除技能</button>}
          {detail.builtin && <span className="builtin-protect-note"><ShieldCheck size={13} />系统内嵌技能不可删除，可通过右上角开关停用</span>}
          <button className="secondary-button" onClick={() => setDetailId(null)}>关闭</button>
          <button className="primary-button" disabled={saving} onClick={() => { void organize([detail.id], detailForm).then((saved) => { if (saved) setDetailId(null) }) }}>{saving ? '保存中…' : '保存分类与分组'}</button>
        </div>
      </div>
    </Modal>}
  </div>
}
