import nodemailer from 'nodemailer'
import type { Attachment, EmailSettings } from '../../shared/types'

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
  const transporter = createTransporter(settings, password)
  await transporter.sendMail({
    from: settings.from.trim() || settings.user,
    to: recipients.join(', '),
    subject: options.subject,
    text: options.text,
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
      await transporter.sendMail({
        from: settings.from.trim() || settings.user,
        to: recipients.join(', '),
        subject: 'AI Mate 邮件通知测试',
        text: '这是一封来自 AI Mate 的测试邮件，说明你的邮箱配置已生效，定时任务结果将推送到此邮箱。',
      })
      return { success: true, message: `连接成功，测试邮件已发送至 ${recipients.join('、')}` }
    }
    return { success: true, message: 'SMTP 连接成功。配置收件人后即可接收定时任务推送。' }
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    return { success: false, message: `邮件连接失败：${text}` }
  }
}
