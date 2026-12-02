/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { EXECUTION_MODE_PROFILES } from '../../shared/data'
import type { Session } from '../../shared/types'

const modeNames: Record<Session['mode'], string> = { chat: '智能办公', agent: '智能办公', team: '团队协作' }

function formatMoment(timestamp: number): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return '未知时间'
  return date.toISOString().replace('T', ' ').slice(0, 16)
}

function safeFileName(value: string): string {
  const printable = Array.from(value).filter((char) => char.charCodeAt(0) >= 32).join('')
  return printable
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .slice(0, 60) || '对话记录'
}

/** 导出文件名：`AI Mate - 标题 - 2026-12-01.md`，跨平台安全。 */
export function sessionExportFileName(session: Session, now = Date.now()): string {
  return `AI Mate - ${safeFileName(session.title)} - ${new Date(now).toISOString().slice(0, 10)}.md`
}

/**
 * 把会话渲染为可长期留档的 Markdown：保留提问、回答、时间、附件与结果文件，
 * 不写入执行日志、思考过程与任何密钥，便于直接分享或纳入知识库。
 */
export function sessionToMarkdown(session: Session, now = Date.now()): string {
  const lines: string[] = []
  lines.push(`# ${session.title}`, '')
  lines.push('> 由 AI Mate 导出，内容保存在本机。', '')
  lines.push(`- 工作模式：${modeNames[session.mode]}`)
  lines.push(`- 执行模式：${EXECUTION_MODE_PROFILES[session.executionMode]?.name || session.executionMode}`)
  lines.push(`- 工作区：\`${session.workspace}\``)
  lines.push(`- 创建时间：${formatMoment(session.createdAt)}`)
  lines.push(`- 最后更新：${formatMoment(session.updatedAt)}`)
  lines.push(`- 消息数量：${session.messages.length} 条`)
  lines.push(`- 导出时间：${formatMoment(now)}`, '', '---', '')

  if (!session.messages.length) {
    lines.push('_本次会话还没有消息。_')
  }

  for (const message of session.messages) {
    const role = message.role === 'user' ? '我' : 'AI Mate'
    lines.push(`## ${role} · ${formatMoment(message.createdAt)}`, '')
    lines.push(message.content?.trim() || '_（无文字内容）_', '')
    if (message.status === 'failed') lines.push('> 该条回复生成失败。', '')
    if (message.attachments?.length) {
      lines.push('**附件**', '')
      for (const attachment of message.attachments) lines.push(`- ${attachment.name}`)
      lines.push('')
    }
    lines.push('---', '')
  }

  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`
}
