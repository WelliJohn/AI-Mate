/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import nodemailer from 'nodemailer'
import type { Attachment, EmailSettings } from '../../shared/types'
import { buildOutboundMessage, markdownToEmailHtml, wrapEmailHtml } from './message-format'

function createTransporter(settings: EmailSettings, password: string) {
  return nodemailer.createTransport({
    host: settings.smtpHost,
    port: settings.smtpPort,
    secure: settings.secure,
    auth: { user: settings.user, pass: password },
  })
}

function assertConfig(settings: EmailSettings): void {
  if (!settings.smtpHost.trim()) throw new Error('请先在「设置 → 邮件通知」中配置 SMTP 服务器')
  if (!settings.user.trim()) throw new Error('请先配置邮箱账号')
}

export async function sendScheduleEmail(
  settings: EmailSettings,
  password: string,
  options: { subject: string; text: string; recipients?: string[]; attachments?: Attachment[] },
): Promise<void> {
  assertConfig(settings)
  const recipients = (options.recipients?.length ? options.recipients : settings.recipients).filter(Boolean)
  if (!recipients.length) throw new Error('请先在「设置 → 邮件通知」中配置收件人邮箱')
  // Markdown 正文同时渲染为 HTML 与纯文本，兼容各类邮件客户端并保证可读性。
  const message = buildOutboundMessage(options.subject, options.text)
  const transporter = createTransporter(settings, password)
  await transporter.sendMail({
    from: settings.from.trim() || settings.user,
    to: recipients.join(', '),
    subject: options.subject,
    text: message.plain,
    html: message.html,
    attachments: (options.attachments || []).map((file) => ({ filename: file.name, path: file.path })),
  })
}

export async function testEmailConnection(settings: EmailSettings, password: string): Promise<{ success: boolean; message: string }> {
  try {
    assertConfig(settings)
    const transporter = createTransporter(settings, password)
    await transporter.verify()
    const recipients = settings.recipients.filter(Boolean)
    if (recipients.length) {
      const title = 'AI Mate 邮件通知测试'
      const body = `**AI Mate 邮件通知测试**

这是一封来自 AI Mate 的测试邮件，说明你的邮箱配置已生效。

- 定时任务结果将以排版后的 HTML 邮件推送，**链接可直接点击**
- 附件任务会随邮件一并发送
- 不支持 HTML 的客户端会自动回退到纯文本`
      const message = buildOutboundMessage(title, body)
      await transporter.sendMail({
        from: settings.from.trim() || settings.user,
        to: recipients.join(', '),
        subject: title,
        text: message.plain,
        html: wrapEmailHtml(title, markdownToEmailHtml(body)),
      })
      return { success: true, message: `连接成功，测试邮件已发送至 ${recipients.join('、')}` }
    }
    return { success: true, message: 'SMTP 连接成功。配置收件人后即可接收定时任务推送。' }
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    return { success: false, message: `邮件连接失败：${text}` }
  }
}
