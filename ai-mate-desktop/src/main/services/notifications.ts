/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { createHmac } from 'node:crypto'
import type { AppSettings, NotificationChannel, WebhookChannel, WebhookNotificationSettings } from '../../shared/types'
import { toDingTalkMarkdown, toFeishuMarkdown } from './message-format'

export const notificationChannelNames: Record<NotificationChannel, string> = { email: '邮箱', dingtalk: '钉钉', feishu: '飞书' }

export function assertNotificationVerified(settings: AppSettings, channel: NotificationChannel): void {
  if (channel === 'email') {
    if (!settings.email.testedAt) throw new Error('请先在「设置 → 通知渠道」中完成邮箱连接测试')
    return
  }
  const config = settings[channel]
  if (!config.hasWebhook || !config.webhookEncrypted || !config.testedAt) {
    throw new Error(`请先在「设置 → 通知渠道」中完成${notificationChannelNames[channel]}连接测试`)
  }
}

function validatedWebhook(channel: WebhookChannel, value: string): URL {
  if (!value.trim()) throw new Error(`请先填写${notificationChannelNames[channel]}机器人 Webhook`)
  const url = new URL(value.trim())
  const valid = url.protocol === 'https:' && (channel === 'dingtalk'
    ? url.hostname === 'oapi.dingtalk.com' && url.pathname === '/robot/send'
    : url.hostname === 'open.feishu.cn' && url.pathname.startsWith('/open-apis/bot/v2/hook/'))
  if (!valid) throw new Error(`${notificationChannelNames[channel]} Webhook 地址不正确`)
  return url
}

function signedWebhook(channel: WebhookChannel, webhook: string, secret: string): { url: URL; timestamp: string; sign?: string } {
  const url = validatedWebhook(channel, webhook)
  const timestamp = channel === 'dingtalk' ? String(Date.now()) : String(Math.floor(Date.now() / 1000))
  if (!secret) return { url, timestamp }
  if (channel === 'dingtalk') {
    const sign = createHmac('sha256', secret).update(`${timestamp}\n${secret}`).digest('base64')
    url.searchParams.set('timestamp', timestamp)
    url.searchParams.set('sign', sign)
    return { url, timestamp, sign }
  }
  const sign = createHmac('sha256', `${timestamp}\n${secret}`).update('').digest('base64')
  return { url, timestamp, sign }
}

type MessageKind = 'text' | 'markdown'

interface OutboundPayload {
  kind: MessageKind
  title: string
  /** markdown 模式下为已按平台适配的 markdown；text 模式下为纯文本。 */
  content: string
}

/** 按平台原生消息结构组装：钉钉 markdown / 飞书 interactive 卡片(lark_md)，测试文本用 text。 */
function buildBody(channel: WebhookChannel, payload: OutboundPayload, signed: { timestamp: string; sign?: string }): Record<string, unknown> {
  if (channel === 'dingtalk') {
    // 钉钉签名在 URL query，body 只放消息本身。
    return payload.kind === 'markdown'
      ? { msgtype: 'markdown', markdown: { title: payload.title, text: payload.content } }
      : { msgtype: 'text', text: { content: payload.content } }
  }
  const signFields = signed.sign ? { timestamp: signed.timestamp, sign: signed.sign } : { timestamp: signed.timestamp }
  if (payload.kind === 'markdown') {
    return {
      ...signFields,
      msg_type: 'interactive',
      card: {
        config: { wide_screen_mode: true, enable_forward: true },
        header: { title: { tag: 'plain_text', content: payload.title }, template: 'purple' },
        elements: [{ tag: 'div', text: { tag: 'lark_md', content: payload.content } }],
      },
    }
  }
  return { ...signFields, msg_type: 'text', content: JSON.stringify({ text: payload.content }) }
}

async function post(channel: WebhookChannel, webhook: string, secret: string, payload: OutboundPayload): Promise<void> {
  const signed = signedWebhook(channel, webhook, secret.trim())
  const response = await fetch(signed.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildBody(channel, payload, signed)),
    signal: AbortSignal.timeout(15000),
  })
  const raw = await response.text()
  let data: Record<string, unknown> = {}
  try { data = JSON.parse(raw) as Record<string, unknown> } catch { /* 状态码兜底 */ }
  if (!response.ok) throw new Error(`${notificationChannelNames[channel]}返回 HTTP ${response.status}`)
  if (channel === 'dingtalk' && Number(data.errcode) !== 0) {
    throw new Error(String(data.errmsg || `钉钉返回错误码 ${String(data.errcode)}`))
  }
  if (channel === 'feishu' && Number(data.code ?? data.StatusCode) !== 0) {
    throw new Error(String(data.msg || data.message || `飞书返回错误码 ${String(data.code ?? data.StatusCode)}`))
  }
}

export async function sendScheduleWebhook(
  channel: WebhookChannel,
  config: WebhookNotificationSettings,
  webhook: string,
  secret: string,
  options: { subject: string; text: string },
): Promise<void> {
  if (!config.hasWebhook) throw new Error(`请先配置${notificationChannelNames[channel]}机器人 Webhook`)
  const title = options.subject.replace(/^【AI Mate 定时任务】/, '').trim() || 'AI Mate 定时任务结果'
  // options.text 是 Markdown，按平台渲染为其原生 markdown（链接均可点击）。
  const content = channel === 'dingtalk' ? toDingTalkMarkdown(title, options.text) : toFeishuMarkdown(title, options.text)
  await post(channel, webhook, secret, { kind: 'markdown', title, content })
}

export async function testWebhookConnection(channel: WebhookChannel, webhook: string, secret: string): Promise<{ success: boolean; message: string }> {
  try {
    const title = 'AI Mate 通知测试'
    const sample = '**连接成功**，定时任务结果将推送到此机器人。\n\n- 普通列表项\n- 可点击链接：[AI Mate 官网](https://www.skillhub.cn)\n- 表格等不支持的元素会自动降级为文本'
    const content = channel === 'dingtalk' ? toDingTalkMarkdown(title, sample) : toFeishuMarkdown(title, sample)
    await post(channel, webhook, secret, { kind: 'markdown', title, content })
    return { success: true, message: `${notificationChannelNames[channel]}连接成功，测试消息已发送` }
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    return { success: false, message: `${notificationChannelNames[channel]}连接失败：${text}` }
  }
}
