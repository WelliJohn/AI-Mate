/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { ModelClient, ModelMessage } from '../agent/model'
import type { MeetingMinutesPatch, MeetingStyle } from '../../shared/types'

export interface SummaryInput {
  title: string
  transcript: string
  style: MeetingStyle
  speakerCount: number
  durationSeconds: number
}

const STYLE_GUIDE: Record<MeetingStyle, string> = {
  concise: '简洁版：用短句和要点，保留结论、责任人和时间节点，避免重复与套话。',
  formal: '正式版：使用完整的书面表达，背景、讨论过程、结论与后续安排都要交代清楚，适合归档和向上汇报。',
}

/**
 * 会议纪要提示词。要求模型只输出 JSON，便于主进程结构化落库；
 * 转写稿按发言人聚合，避免逐句编号占用过多上下文。
 */
export function buildSummaryMessages(input: SummaryInput): ModelMessage[] {
  const system = [
    '你是专业的中文会议纪要助理。请根据会议转写稿整理结构化纪要，只依据稿件内容，不虚构事实。',
    '输出必须是严格的 JSON 对象，不要 Markdown 代码块，不要任何解释性文字。',
    'JSON 字段固定为：summary、viewpoints、decisions、todos、openIssues，所有值都是字符串。',
    '多条目内容用「- 」开头的换行列表；没有内容时写「无」。',
    STYLE_GUIDE[input.style],
  ].join('\n')
  const user = [
    `会议标题：${input.title}`,
    `参会规模：约 ${input.speakerCount || 1} 位发言人`,
    `会议时长：约 ${Math.max(1, Math.round(input.durationSeconds / 60))} 分钟`,
    '',
    '会议转写稿：',
    input.transcript.slice(0, 120000),
  ].join('\n')
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]
}

function toText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value)) return value.map((item) => toText(item)).filter(Boolean).map((item) => item.startsWith('- ') ? item : `- ${item}`).join('\n')
  if (value && typeof value === 'object') return JSON.stringify(value)
  return ''
}

/** 兼容模型偶发包裹代码块、前后夹杂说明的情况。 */
export function parseMinutesResponse(raw: string): MeetingMinutesPatch {
  const text = String(raw || '').trim()
  if (!text) throw new Error('大模型未返回会议纪要内容')
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1] : text
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('大模型返回的会议纪要不是有效的 JSON')
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>
  } catch {
    throw new Error('大模型返回的会议纪要 JSON 无法解析，请重试')
  }
  const patch: MeetingMinutesPatch = {
    summary: toText(parsed.summary ?? parsed.摘要 ?? parsed.会议摘要),
    viewpoints: toText(parsed.viewpoints ?? parsed.讨论观点 ?? parsed.观点),
    decisions: toText(parsed.decisions ?? parsed.会议决议 ?? parsed.决议),
    todos: toText(parsed.todos ?? parsed.待办清单 ?? parsed.待办),
    openIssues: toText(parsed.openIssues ?? parsed.open_issues ?? parsed.遗留问题 ?? parsed.待解决问题),
  }
  if (!patch.summary && !patch.viewpoints && !patch.decisions && !patch.todos && !patch.openIssues) {
    throw new Error('大模型未返回可用的会议纪要字段')
  }
  return patch
}

/** 把转写分段整理成带发言人、时间戳的上下文，降低模型理解成本。 */
export function transcriptForPrompt(
  segments: Array<{ speakerLabel: string; startMs: number; content: string }>,
): string {
  return segments
    .map((segment) => {
      const total = Math.max(0, Math.floor(segment.startMs / 1000))
      const mm = String(Math.floor(total / 60)).padStart(2, '0')
      const ss = String(total % 60).padStart(2, '0')
      return `[${mm}:${ss}] ${segment.speakerLabel}：${segment.content}`
    })
    .join('\n')
}

export async function summarizeMeeting(
  client: ModelClient,
  input: SummaryInput,
  signal?: AbortSignal,
): Promise<MeetingMinutesPatch> {
  const result = await client.complete(buildSummaryMessages(input), [], signal, true, 180000)
  return parseMinutesResponse(result.content)
}
