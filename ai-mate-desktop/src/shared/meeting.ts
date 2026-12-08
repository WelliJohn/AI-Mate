/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { MeetingRecord, MeetingStyle, MeetingTaskStatus } from './types'

/** 本地音频自定义协议：主进程按会议 id 读取本地文件，支持 Range seek。 */
export function meetingAudioUrl(meetingId: number): string {
  if (!Number.isSafeInteger(meetingId) || meetingId <= 0) throw new Error('会议编号无效')
  return `aimate-meeting://audio/${meetingId}`
}

export function meetingStatusLabel(status: MeetingTaskStatus): string {
  return ({
    pending: '排队等待处理',
    asr_running: '正在转写音频',
    asr_failed: '转写失败',
    summarizing: '正在生成会议纪要',
    completed: '已完成',
    failed: '处理失败',
  } as Record<MeetingTaskStatus, string>)[status]
}

export function meetingProcessing(status: MeetingTaskStatus): boolean {
  return status === 'pending' || status === 'asr_running' || status === 'summarizing'
}

export function meetingFailed(status: MeetingTaskStatus): boolean {
  return status === 'failed' || status === 'asr_failed'
}

export function meetingStyleLabel(style: MeetingStyle): string {
  return style === 'concise' ? '简洁版' : '正式版'
}

/** 毫秒 → mm:ss（超过 1 小时自动进位为 hh:mm:ss）。 */
export function formatTimestamp(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(seconds).padStart(2, '0')
  return hours > 0 ? `${String(hours).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`
}

export function formatDurationSeconds(seconds: number): string {
  if (!seconds || seconds <= 0) return '00:00'
  return formatTimestamp(seconds * 1000)
}

/** 发言人配色：同一发言人稳定同色。 */
export function speakerTone(label: string): number {
  let hash = 0
  for (let index = 0; index < label.length; index += 1) hash = (hash * 31 + label.charCodeAt(index)) % 997
  return hash % 5
}

export function meetingSourceLabel(source: MeetingRecord['sourceType']): string {
  return source === 'mic' ? '麦克风录音' : '音频上传'
}

/** 把结构化纪要渲染为 Markdown，供导出使用。 */
export function minutesToMarkdown(input: {
  title: string
  style: MeetingStyle
  summary: string
  viewpoints: string
  decisions: string
  todos: string
  openIssues: string
  modelName?: string | null
  createTime?: string
}): string {
  const section = (heading: string, body: string) => `## ${heading}\n\n${body?.trim() || '（无内容）'}\n`
  return [
    `# ${input.title}`,
    '',
    `- 纪要风格：${meetingStyleLabel(input.style)}`,
    ...(input.createTime ? [`- 会议时间：${input.createTime}`] : []),
    ...(input.modelName ? [`- 生成模型：${input.modelName}`] : []),
    '',
    section('一、会议摘要', input.summary),
    section('二、讨论观点', input.viewpoints),
    section('三、会议决议', input.decisions),
    section('四、待办清单', input.todos),
    section('五、遗留问题', input.openIssues),
  ].join('\n')
}
