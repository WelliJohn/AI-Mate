import { createHmac } from 'node:crypto'
import type { AppSettings, NotificationChannel, WebhookChannel, WebhookNotificationSettings } from '../../shared/types'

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

async function postWebhook(channel: WebhookChannel, webhook: string, secret: string, text: string): Promise<void> {
  const signed = signedWebhook(channel, webhook, secret.trim())
  const content = text.slice(0, 18000)
  const body = channel === 'dingtalk'
    ? { msgtype: 'text', text: { content } }
    : { timestamp: signed.timestamp, ...(signed.sign ? { sign: signed.sign } : {}), msg_type: 'text', content: JSON.stringify({ text: content }) }
  const response = await fetch(signed.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  })
  const raw = await response.text()
  let payload: Record<string, unknown> = {}
  try { payload = JSON.parse(raw) as Record<string, unknown> } catch { /* Handled by the status checks below. */ }
  if (!response.ok) throw new Error(`${notificationChannelNames[channel]}返回 HTTP ${response.status}`)
  if (channel === 'dingtalk' && Number(payload.errcode) !== 0) {
    throw new Error(String(payload.errmsg || `钉钉返回错误码 ${String(payload.errcode)}`))
  }
  if (channel === 'feishu' && Number(payload.code ?? payload.StatusCode) !== 0) {
    throw new Error(String(payload.msg || payload.message || `飞书返回错误码 ${String(payload.code ?? payload.StatusCode)}`))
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
  await postWebhook(channel, webhook, secret, `${options.subject}\n${options.text}`)
}

export async function testWebhookConnection(channel: WebhookChannel, webhook: string, secret: string): Promise<{ success: boolean; message: string }> {
  try {
    await postWebhook(channel, webhook, secret, `AI Mate ${notificationChannelNames[channel]}通知测试\n连接成功，定时任务结果将推送到此机器人。`)
    return { success: true, message: `${notificationChannelNames[channel]}连接成功，测试消息已发送` }
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    return { success: false, message: `${notificationChannelNames[channel]}连接失败：${text}` }
  }
}
