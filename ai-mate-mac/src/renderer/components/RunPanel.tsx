/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { LockKeyhole, Sparkles } from 'lucide-react'
import type { Activity, AgentDefinition, Session, Subtask } from '@shared/types'
import { StatusIcon } from './ui'

export function statusName(status: Session['status']): string {
  return ({ idle: '待执行', planning: '规划中', running: '执行中', completed: '已完成', failed: '失败', cancelled: '已停止' })[status]
}

export default function RunPanel({ session, agents, activities, subtasks }: { session: Session; agents: AgentDefinition[]; activities: Activity[]; subtasks: Subtask[] }) {
  const running = session.status === 'running' || session.status === 'planning'
  return <aside className="run-panel">
    <header><div><span className={`status-dot ${running ? 'pulse' : ''}`} /><strong>执行过程</strong></div><span className={`run-status state-${session.status}`}>{statusName(session.status)}</span></header>
    <div className="run-panel-body">
      {subtasks.length > 0 && <section className="subtask-section"><h3>任务拆解 <span>{subtasks.filter((task) => task.status === 'completed').length}/{subtasks.length}</span></h3><div className="subtask-list">{subtasks.map((task) => <div className={`subtask ${task.status}`} key={task.id}><div className="subtask-status"><StatusIcon status={task.status} /></div><div><strong>{task.title}</strong><span>{agents.find((agent) => agent.id === task.agentId)?.name}</span></div></div>)}</div></section>}
      <section className="activity-section"><h3>实时动态 {activities.length > 0 && <span>{activities.length}</span>}</h3>{activities.length === 0 ? <div className="run-empty"><div><Sparkles size={24} /></div><strong>{running ? '正在准备工作环境' : '准备就绪'}</strong><p>{running ? '正在加载技能与工作区上下文' : '发送任务后，这里会展示 Agent 分工、技能调用和执行进度。'}</p></div> : <div className="activity-list">{[...activities].reverse().slice(0, 40).map((activity) => { const agent = agents.find((item) => item.id === activity.agentId); return <div className={`activity-item ${activity.status}`} key={activity.id}><div className="activity-icon"><StatusIcon status={activity.status} /></div><div><strong>{activity.label}</strong><span>{agent?.name || (activity.kind === 'tool' ? '技能调用' : 'AI Mate')} · {new Date(activity.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>{activity.detail && <p title={activity.detail}>{activity.detail}</p>}</div></div> })}</div>}</section>
    </div>
    <footer><span><LockKeyhole size={12} />本地安全执行</span><span>{session.mode === 'team' ? '多专家并行协作' : '技能按需组合'}</span></footer>
  </aside>
}
