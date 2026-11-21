/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useMemo, useState } from 'react'
import { ArrowDownToLine, BrainCircuit, Check, ChevronDown, ChevronRight, CornerDownRight, LoaderCircle, TerminalSquare, XCircle } from 'lucide-react'
import type { Activity, AgentDefinition, Subtask, ToolCallTrace } from '@shared/types'

export interface TaskStep {
  id: string
  title: string
  status: Activity['status']
  detail?: string
  reasoning?: string
  agentName?: string
  toolCall?: ToolCallTrace
  kind: 'subtask' | 'plan' | 'tool' | 'agent' | 'reasoning'
}

const MAX_COLLAPSED_STEPS = 30
const MAX_DETAIL_CHARS = 4000
/** 标题右侧“最新一步”文案的字数上限，超出直接截断成 …… */
const MAX_LATEST_CHARS = 10

function stepTitle(activity: Activity, agents: AgentDefinition[]): string {
  const agentName = activity.agentId ? agents.find((agent) => agent.id === activity.agentId)?.name : undefined
  const label = activity.kind === 'tool' ? toolDisplayName(activity.label) : activity.label
  return agentName ? `${agentName} · ${label}` : label
}

function toolDisplayName(label: string): string {
  const labels: Record<string, string> = {
    list_files: '查看工作区文件',
    read_file: '读取文件',
    extract_document: '提取文档内容',
    parse_pdf: '解析 PDF',
    batch_read_files: '批量读取文件',
    batch_write_files: '批量写入文件',
    batch_extract_documents: '批量提取文档',
    ocr_document: '识别文档文字',
    write_file: '写入文件',
    search_files: '检索相关资料',
    create_document: '生成文档',
    edit_document: '编辑文档',
    merge_pdf: '合并 PDF',
    extract_pdf_pages: '提取 PDF 页面',
    python_run: '运行 Python',
    shell_exec: '执行命令',
    run_command: '执行命令',
    web_fetch: '抓取网页资料',
  }
  if (labels[label]) return labels[label]
  if (label.startsWith('mcp__')) return '调用扩展工具'
  return label
}

function splitReasoningSteps(reasoning: string): string[] {
  return reasoning
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .flatMap((block) => {
      const lines = block.split('\n').map((line) => line.trim()).filter(Boolean)
      return lines.length > 1 ? lines : [block]
    })
}

function detailOf(activity: Activity): string | undefined {
  if (!activity.detail) return undefined
  const text = activity.detail.trim()
  return text.length > 240 ? `${text.slice(0, 240)}…` : text
}

function clip(text: string): string {
  return text.length > MAX_DETAIL_CHARS ? `${text.slice(0, MAX_DETAIL_CHARS)}\n…（已截断，完整结果见审计日志）` : text
}

/** 标题右侧展示的最新一步提炼文案：超过 10 个字截断为 “…” */
export function latestStepPreview(steps: TaskStep[]): { text: string; title: string } | undefined {
  const latest = steps[steps.length - 1]
  if (!latest) return undefined
  const title = latest.title.trim()
  if (!title) return undefined
  const text = title.length > MAX_LATEST_CHARS ? `${title.slice(0, MAX_LATEST_CHARS)}...` : title
  return { text, title }
}

function formatInput(input: unknown): string {
  if (input === null || input === undefined) return '（无入参）'
  if (typeof input === 'string') return input
  try {
    return JSON.stringify(input, null, 2)
  } catch {
    return String(input)
  }
}

function StepIcon({ status }: { status: Activity['status'] }) {
  if (status === 'running') return <LoaderCircle size={13} className="spin step-icon-running" />
  if (status === 'failed') return <XCircle size={13} className="step-icon-failed" />
  return <Check size={12} className="step-icon-done" />
}

function ToolCallDetail({ trace }: { trace: ToolCallTrace }) {
  return <div className="tool-trace">
    <div className="tool-trace-row">
      <span className="tool-trace-label"><TerminalSquare size={11} />工具</span>
      <code className="tool-trace-name">{trace.tool}</code>
      {typeof trace.durationMs === 'number' && <span className="tool-trace-duration">{trace.durationMs < 1000 ? `${trace.durationMs}ms` : `${(trace.durationMs / 1000).toFixed(1)}s`}</span>}
    </div>
    <div className="tool-trace-block">
      <span className="tool-trace-caption"><CornerDownRight size={10} />入参</span>
      <pre className="tool-trace-code input">{clip(formatInput(trace.input))}</pre>
    </div>
    {trace.output !== undefined && <div className="tool-trace-block">
      <span className="tool-trace-caption"><ArrowDownToLine size={10} />返回结果</span>
      <pre className="tool-trace-code output">{clip(trace.output)}</pre>
    </div>}
  </div>
}

function StepRow({ step, defaultOpen, defaultOpenLatest }: { step: TaskStep; defaultOpen: boolean; defaultOpenLatest?: boolean }) {
  const hasDetail = Boolean(step.detail || step.reasoning || step.toolCall)
  const [open, setOpen] = useState(defaultOpen || (defaultOpenLatest ?? false))
  return <li className={`task-step task-step-${step.status}`}>
    <span className="task-step-marker"><StepIcon status={step.status} /></span>
    <div className="task-step-body">
      {hasDetail
        ? <button className="task-step-header" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span className="task-step-title">{step.title}</span>
          {step.status === 'running' && <span className="task-step-live">进行中</span>}
          <span className="task-step-chevron-hint">{open ? '收起详情' : '查看详情'}</span>
        </button>
        : <div className="task-step-header static">
          <span className="task-step-title">{step.title}</span>
          {step.status === 'running' && <span className="task-step-live">进行中</span>}
        </div>}
      {hasDetail && open && <div className="task-step-detail">
        {step.agentName && <span className="task-step-agent">{step.agentName}</span>}
        {step.toolCall
          ? <ToolCallDetail trace={step.toolCall} />
          : <p>{step.reasoning || step.detail}</p>}
      </div>}
    </div>
  </li>
}

/**
 * 统一执行步骤：把任务拆解、活动时间线和模型思考过程合并为有序的核心步骤。
 * 整个块默认折叠，只显示标题与进度，点击标题展开；展开后每步的工具入参/返回、原始输出仍各自折叠。
 */
export default function TaskSteps({ activities, subtasks, agents, running, reasoning = '', defaultExpanded = false }: {
  activities: Activity[]
  subtasks: Subtask[]
  agents: AgentDefinition[]
  running: boolean
  reasoning?: string
  /** 测试或外部受控场景使用：初始是否展开，实际交互仍由内部状态控制 */
  defaultExpanded?: boolean
}) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const steps = useMemo<TaskStep[]>(() => {
    const result: TaskStep[] = []
    for (const task of subtasks) {
      result.push({
        id: task.id,
        kind: 'subtask',
        title: task.title,
        status: task.status === 'queued' ? 'running' : task.status,
        detail: task.description,
        agentName: agents.find((agent) => agent.id === task.agentId)?.name,
      })
    }
    // 系统状态（自动重试、空结果恢复等）并入相邻步骤，不再单列“系统状态”分组
    for (const activity of activities) {
      if (activity.kind === 'system') continue
      result.push({
        id: activity.id,
        kind: activity.kind,
        title: stepTitle(activity, agents),
        status: activity.status,
        detail: detailOf(activity),
        toolCall: activity.toolCall,
      })
    }
    const reasoningSteps = splitReasoningSteps(reasoning)
    reasoningSteps.forEach((text, index) => {
      result.push({
        id: `reasoning-${index}`,
        kind: 'reasoning',
        title: reasoningTitle(text),
        status: 'completed',
        reasoning: text,
      })
    })
    return result.slice(-MAX_COLLAPSED_STEPS)
  }, [activities, subtasks, agents, reasoning])

  const reasoningCount = splitReasoningSteps(reasoning).length
  if (!steps.length) return null
  const runningCount = steps.filter((step) => step.status === 'running').length
  const failed = steps.some((step) => step.status === 'failed')
  const lastIndex = steps.length - 1
  const latest = latestStepPreview(steps)
  return <section className={`task-steps ${expanded ? 'is-expanded' : 'is-collapsed'}${running ? ' is-running' : ''}`} aria-label="任务执行步骤">
    <button className="task-steps-title" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      <BrainCircuit size={14} />
      <strong>执行步骤</strong>
      {latest && <span className="task-steps-latest" title={latest.title}>{latest.text}</span>}
      {running
        ? <span className="task-steps-progress"><LoaderCircle size={12} className="spin" />{runningCount ? '正在执行…' : '准备中…'}</span>
        : <span className={`task-steps-summary ${failed ? 'has-failed' : ''}`}>{failed ? '部分步骤失败' : `共 ${steps.length} 步`}</span>}
    </button>
    {expanded && <>
      <ol className="task-step-list">
        {steps.map((step, index) => <StepRow
          key={step.id}
          step={step}
          defaultOpen={false}
          defaultOpenLatest={running && index === lastIndex && step.status === 'running'}
        />)}
      </ol>
      {reasoningCount > 0 && <footer className="task-steps-foot"><BrainCircuit size={11} /><span>已折叠 {reasoningCount} 段模型思考，点击对应步骤可查看详情</span></footer>}
    </>}
  </section>
}

function reasoningTitle(text: string): string {
  const first = text.replace(/^[#>*\-\d.\s]+/, '').trim()
  const title = first.split('\n')[0]
  return title.length > 38 ? `${title.slice(0, 38)}…` : title || '模型思考'
}
