import { useState } from 'react'
import { Bot, ChevronDown, ChevronRight, ClipboardList, Cog, Sparkles, Wrench } from 'lucide-react'
import type { Activity, AgentDefinition, Subtask } from '@shared/types'
import { StatusIcon } from './ui'

const groupMeta = {
  plan: { label: '任务规划', icon: ClipboardList },
  tool: { label: '技能与工具调用', icon: Wrench },
  agent: { label: '专家协作过程', icon: Bot },
  system: { label: '系统状态', icon: Cog },
}

export default function ProcessTimeline({ activities, subtasks, agents, running }: { activities: Activity[]; subtasks: Subtask[]; agents: AgentDefinition[]; running: boolean }) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const groups = (['plan', 'tool', 'agent', 'system'] as const).map((kind) => ({ kind, items: activities.filter((activity) => activity.kind === kind) })).filter((group) => group.items.length)
  if (!groups.length && !subtasks.length) return null
  const isCollapsed = (key: string) => collapsed[key] ?? true
  const toggle = (key: string) => setCollapsed((current) => ({ ...current, [key]: !isCollapsed(key) }))
  return <section className="process-timeline" aria-label="任务执行过程">
    <header className="process-title"><div><Sparkles size={14} /><strong>执行过程</strong>{running && <span className="live-tag">LIVE</span>}</div><span>{activities.length} 条记录</span></header>
    {subtasks.length > 0 && <div className="process-group"><button className="process-group-header" aria-expanded={!isCollapsed('subtasks')} onClick={() => toggle('subtasks')}>{isCollapsed('subtasks') ? <ChevronRight size={14} /> : <ChevronDown size={14} />}<ClipboardList size={14} /><strong>任务拆解与分工</strong><span>{subtasks.filter((task) => task.status === 'completed').length}/{subtasks.length}</span></button>{!isCollapsed('subtasks') && <div className="process-group-body">{subtasks.map((task) => <div className={`process-row ${task.status}`} key={task.id}><StatusIcon status={task.status} /><div><strong>{task.title}</strong><p>{task.description}</p><span>{agents.find((agent) => agent.id === task.agentId)?.name}</span></div></div>)}</div>}</div>}
    {groups.map(({ kind, items }) => {
      const meta = groupMeta[kind]
      const Icon = meta.icon
      return <div className="process-group" key={kind}><button className="process-group-header" aria-expanded={!isCollapsed(kind)} onClick={() => toggle(kind)}>{isCollapsed(kind) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}<Icon size={14} /><strong>{meta.label}</strong><span>{items.length}</span>{items.some((item) => item.status === 'running') && <i className="process-running-dot" />}</button>{!isCollapsed(kind) && <div className="process-group-body">{items.map((activity) => <div className={`process-row ${activity.status}`} key={activity.id}><StatusIcon status={activity.status} /><div><strong>{activity.label}</strong>{activity.detail && <p>{activity.detail}</p>}<span>{agents.find((agent) => agent.id === activity.agentId)?.name || new Date(activity.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span></div></div>)}</div>}</div>
    })}
  </section>
}
