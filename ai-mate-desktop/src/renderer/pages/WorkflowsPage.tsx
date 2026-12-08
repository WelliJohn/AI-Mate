/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useState } from 'react'
import { Bot, Check, Clock3, FileText, Pencil, Play, Plus, Repeat2, Sparkles, Trash2, Users, WandSparkles, X } from 'lucide-react'
import type { AgentMode, SkillDefinition, Workflow } from '@shared/types'
import { Modal, PageHeader } from '../components/ui'
import { useConfirm } from '../components/ConfirmDialog'

interface Props {
  workflows: Workflow[]
  skills: SkillDefinition[]
  onChange: (workflows: Workflow[]) => void
  onRun: (workflow: Workflow, input?: string) => Promise<void>
  notify: (message: string, error?: boolean) => void
}

const modeNames: Record<AgentMode, string> = { chat: '办公', agent: '办公', team: '协同' }

export default function WorkflowsPage({ workflows, skills, onChange, onRun, notify }: Props) {
  const [editing, setEditing] = useState<Workflow | 'new' | null>(null)
  const [running, setRunning] = useState<Workflow | null>(null)
  const [runInput, setRunInput] = useState('')
  const [busy, setBusy] = useState(false)
  const confirm = useConfirm()

  const remove = async (workflow: Workflow) => {
    const ok = await confirm({
      title: '删除这个工作流？',
      message: `「${workflow.name}」将被永久删除。`,
      detail: '已经执行过的任务与生成的文件不受影响。',
      confirmLabel: '删除工作流',
      danger: true,
    })
    if (!ok) return
    try {
      await window.desktop.deleteWorkflow(workflow.id)
      onChange(workflows.filter((item) => item.id !== workflow.id))
      notify('工作流已删除')
    } catch (error) { notify(String(error), true) }
  }

  const execute = async () => {
    if (!running) return
    setBusy(true)
    try {
      await onRun(running, runInput)
      setRunning(null)
      setRunInput('')
    } catch (error) { notify(String(error), true) }
    finally { setBusy(false) }
  }

  return <div className="page-container">
    <PageHeader eyebrow="AUTOMATION" title="把工作方法，沉淀为工作流" description="组合提示词、专业技能与执行模式，让高质量交付可以一键复用。" action={<button className="primary-button" onClick={() => setEditing('new')}><Plus size={17} />新建工作流</button>} />
    <div className="workflow-stats"><div><Repeat2 size={20} /><span><strong>{workflows.length}</strong> 个可复用流程</span></div><div><WandSparkles size={20} /><span><strong>{workflows.reduce((sum, item) => sum + item.runCount, 0)}</strong> 次累计执行</span></div><div><Users size={20} /><span><strong>{workflows.filter((item) => item.mode === 'team').length}</strong> 个多 Agent 协作</span></div></div>
    <div className="workflow-grid">
      {workflows.map((workflow, index) => <article className="workflow-card" key={workflow.id}>
        <div className={`workflow-icon workflow-color-${index % 4}`}>{workflow.mode === 'team' ? <Users size={23} /> : workflow.id.includes('code') ? <Bot size={23} /> : <FileText size={23} />}</div>
        <div className="workflow-card-title"><span className={`mode-pill mode-${workflow.mode}`}>{modeNames[workflow.mode]}模式</span><div className="row-actions"><button className="icon-button" title="编辑" onClick={() => setEditing(workflow)}><Pencil size={15} /></button>{!['weekly-report', 'project-brief', 'code-review', 'data-analysis'].includes(workflow.id) && <button className="icon-button danger" title="删除" onClick={() => void remove(workflow)}><Trash2 size={15} /></button>}</div></div>
        <h3>{workflow.name}</h3><p>{workflow.description || '可复用的智能任务执行流程'}</p>
        <div className="workflow-skills">{workflow.skills.slice(0, 3).map((id) => <span key={id}><Check size={11} />{skills.find((skill) => skill.id === id)?.name || id}</span>)}</div>
        <footer><span><Clock3 size={13} />{workflow.runCount ? `已运行 ${workflow.runCount} 次` : '尚未运行'}</span><button className="run-button" onClick={() => { setRunning(workflow); setRunInput('') }}><Play size={14} fill="currentColor" />运行</button></footer>
      </article>)}
    </div>
    {editing && <WorkflowEditor workflow={editing === 'new' ? undefined : editing} skills={skills} onClose={() => setEditing(null)} onSave={async (input) => {
      try {
        const saved = await window.desktop.saveWorkflow(input)
        onChange([...workflows.filter((item) => item.id !== saved.id), saved])
        setEditing(null)
        notify('工作流已保存')
      } catch (error) { notify(String(error), true) }
    }} />}
    {running && <Modal title={`运行「${running.name}」`} subtitle="补充本次任务的背景，也可以直接按流程默认配置运行。" onClose={() => setRunning(null)}>
      <div className="form-field"><label>本次任务说明（可选）</label><textarea rows={5} value={runInput} onChange={(event) => setRunInput(event.target.value)} placeholder="例如：针对三季度华东区销售数据，重点分析异常波动……" /></div>
      <div className="workflow-preview"><Sparkles size={17} /><div><strong>{modeNames[running.mode]}模式 · {running.skills.length} 项技能</strong><p>执行记录和生成的文件将保存在当前工作区。</p></div></div>
      <div className="modal-actions"><button className="secondary-button" onClick={() => setRunning(null)}><X size={16} />取消</button><button className="primary-button" disabled={busy} onClick={() => void execute()}><Play size={15} />{busy ? '正在启动…' : '开始执行'}</button></div>
    </Modal>}
  </div>
}

function WorkflowEditor({ workflow, skills, onClose, onSave }: { workflow?: Workflow; skills: SkillDefinition[]; onClose: () => void; onSave: (input: Partial<Workflow> & Pick<Workflow, 'name' | 'prompt'>) => Promise<void> }) {
  const [form, setForm] = useState({ name: workflow?.name || '', description: workflow?.description || '', prompt: workflow?.prompt || '', mode: workflow?.mode || 'agent' as AgentMode, skills: workflow?.skills || [] })
  const [saving, setSaving] = useState(false)
  const submit = async () => {
    if (!form.name.trim() || !form.prompt.trim()) return
    setSaving(true)
    await onSave({ ...workflow, ...form, id: workflow?.id })
    setSaving(false)
  }
  return <Modal title={workflow ? '编辑工作流' : '创建可复用工作流'} subtitle="使用 {{input}} 接收运行时的说明，{{workspace}} 注入工作区路径。" onClose={onClose} wide>
    <div className="form-grid"><div className="form-field"><label>工作流名称</label><input autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="例如：竞品分析月报" /></div><div className="form-field"><label>执行模式</label><select value={form.mode} onChange={(event) => setForm({ ...form, mode: event.target.value as AgentMode })}><option value="agent">办公模式</option><option value="team">协同模式</option></select></div></div>
    <div className="form-field"><label>简介</label><input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="说明这个工作流适用于什么场景" /></div>
    <div className="form-field"><label>任务提示词</label><textarea rows={7} value={form.prompt} onChange={(event) => setForm({ ...form, prompt: event.target.value })} placeholder="详细描述目标、输入、执行步骤和交付标准……" /></div>
    <div className="form-field"><label>组合技能</label><div className="skill-checkboxes">{skills.map((skill) => <label key={skill.id} className={form.skills.includes(skill.id) ? 'selected' : ''}><input type="checkbox" checked={form.skills.includes(skill.id)} onChange={() => setForm({ ...form, skills: form.skills.includes(skill.id) ? form.skills.filter((id) => id !== skill.id) : [...form.skills, skill.id] })} />{skill.name}</label>)}</div></div>
    <div className="modal-actions"><button className="secondary-button" onClick={onClose}>取消</button><button className="primary-button" disabled={saving || !form.name.trim() || !form.prompt.trim()} onClick={() => void submit()}>{saving ? '保存中…' : '保存工作流'}</button></div>
  </Modal>
}
