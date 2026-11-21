/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useState } from 'react'
import { Check, Network, ShieldCheck, Sparkles, Users, Zap } from 'lucide-react'
import type { AgentDefinition, AppSettings } from '@shared/types'
import { AgentAvatar, PageHeader, Toggle } from '../components/ui'

interface Props {
  agents: AgentDefinition[]
  settings: AppSettings
  onSave: (settings: AppSettings) => Promise<void>
}

export default function AgentsPage({ agents, settings, onSave }: Props) {
  const [selected, setSelected] = useState(settings.enabledAgents)
  const [saving, setSaving] = useState(false)
  const save = async () => {
    setSaving(true)
    await onSave({ ...settings, enabledAgents: selected })
    setSaving(false)
  }
  return <div className="page-container">
    <PageHeader eyebrow="AGENT TEAM" title="专业 Agent 团队" description="协调官拆解复杂目标，专家并行执行，质量专家独立复核。" action={<button className="primary-button" disabled={saving || !selected.some((id) => id !== 'coordinator')} onClick={() => void save()}><Check size={17} />{saving ? '保存中…' : '保存团队配置'}</button>} />
    <section className="team-hero"><div className="team-orbit"><div className="orbit-center"><Sparkles size={28} /></div>{agents.filter((agent) => agent.id !== 'coordinator').map((agent, index) => <div className={`orbit-node orbit-${index}`} key={agent.id}><AgentAvatar agent={agent} size="small" /></div>)}</div><div><span className="eyebrow">COORDINATED INTELLIGENCE</span><h2>一个目标，一支专业团队</h2><p>子任务相互独立、上下文彼此隔离；协调官统一汇总，不让信息在群聊中失控。</p><div className="team-features"><span><Network size={14} />依赖感知拆解</span><span><Zap size={14} />最多 4 路并行</span><span><ShieldCheck size={14} />角色最小权限</span></div></div></section>
    <div className="agent-grid">{agents.map((agent) => {
      const enabled = selected.includes(agent.id)
      const required = agent.id === 'coordinator'
      return <article className={`agent-card ${enabled ? 'enabled' : ''}`} key={agent.id}>
        <header><AgentAvatar agent={agent} size="large" /><div><span className="agent-role">{agent.role}</span><h3>{agent.name}</h3></div><Toggle checked={enabled} label={`${enabled ? '停用' : '启用'}${agent.name}`} onChange={(checked) => { if (!required) setSelected(checked ? [...selected, agent.id] : selected.filter((id) => id !== agent.id)) }} /></header>
        <p>{agent.description}</p><div className="agent-skills">{agent.skills.map((skill) => <span key={skill}>{skill}</span>)}</div>
        <footer><span className={`status-dot ${enabled ? '' : 'offline'}`} />{required ? '团队核心 · 始终启用' : enabled ? '已加入协作团队' : '未参与团队任务'}</footer>
      </article>
    })}</div>
    <div className="info-banner"><Users size={20} /><div><strong>执行策略</strong><p>团队模式每次拆解 2–4 个子任务，按并发上限调度。协调官只规划和汇总，专业 Agent 根据角色获得不同的文件、文档和开发工具。</p></div></div>
  </div>
}
