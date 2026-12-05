/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useEffect, useState } from 'react'
import { AudioLines, Bot, BookOpen, Cable, Check, ChevronRight, CircleAlert, Download, ExternalLink, FileKey, Film, FolderLock, KeyRound, Keyboard, LoaderCircle, LockKeyhole, Mail, PlugZap, Plus, Settings2, ShieldCheck, SlidersHorizontal, Trash2, Webhook as WebhookIcon, X } from 'lucide-react'
import type { AppSettings, CredentialReference, CredentialState, McpServerConfig, ProviderProfile, WebhookChannel } from '@shared/types'
import { credentialId } from '@shared/credentials'
import { PageHeader, Toggle } from '../components/ui'
import ConnectionsManager from '../components/ConnectionsManager'
import CredentialFields from '../components/CredentialFields'
import ProviderPanel from '../components/ProviderPanel'
import AsrPanel from '../components/AsrPanel'
import VideoPanel from '../components/VideoPanel'
import InstallHelp from '../components/InstallHelp'
import UpdatePanel from '../components/UpdatePanel'
import { keyStoreName, osDisplayName, hasCommandSandbox, modKeyLabel } from '@shared/platform'

interface Props {
  settings: AppSettings
  version: string
  onSave: (settings: AppSettings, emailPassword?: string) => Promise<void>
  onExportAudit: () => Promise<void>
  notify: (message: string, error?: boolean) => void
  embedded?: boolean
  initialTab?: SettingsTab
  mcpServers?: McpServerConfig[]
  onMcpChange?: (servers: McpServerConfig[]) => void
  credentials?: CredentialState[]
  onExpiryChange?: (reference: CredentialReference, expiresAt?: number) => Promise<void>
  onProvidersChange?: (providers: ProviderProfile[], activeId?: string) => void
}

export type SettingsTab = 'providers' | 'asr' | 'video' | 'basic' | 'connections' | 'security' | 'help' | 'about'

export default function SettingsPage({ settings, version, onSave, onExportAudit, notify, embedded = false, initialTab = 'basic', mcpServers = [], onMcpChange = () => undefined, credentials = [], onExpiryChange, onProvidersChange }: Props) {
  const [tab, setTab] = useState<SettingsTab>(initialTab)
  const [form, setForm] = useState(settings)
  const [emailPassword, setEmailPassword] = useState('')
  const [recipientsText, setRecipientsText] = useState(settings.email.recipients.join(', '))
  const [saving, setSaving] = useState(false)
  const [emailTesting, setEmailTesting] = useState(false)
  const [webhookTesting, setWebhookTesting] = useState<WebhookChannel | null>(null)
  const [webhookForms, setWebhookForms] = useState<Record<WebhookChannel, { webhook: string; secret: string }>>({ dingtalk: { webhook: '', secret: '' }, feishu: { webhook: '', secret: '' } })
  useEffect(() => setForm(settings), [settings])
  useEffect(() => setRecipientsText(settings.email.recipients.join(', ')), [settings.email.recipients])
  const currentRecipients = () => recipientsText.split(/[,，\s]+/).map((item) => item.trim()).filter(Boolean)
  const save = async () => {
    setSaving(true)
    try {
      const merged = { ...form, email: { ...form.email, recipients: currentRecipients() } }
      await onSave(merged, emailPassword || undefined)
      setEmailPassword('')
    }
    finally { setSaving(false) }
  }
  const testEmail = async () => {
    setEmailTesting(true)
    try {
      const email = { ...form.email, recipients: currentRecipients() }
      const result = await window.desktop.testEmail(email, emailPassword || undefined)
      if (result.success && result.settings) {
        setForm(result.settings)
        await onSave(result.settings)
        setEmailPassword('')
      }
      notify(result.message, !result.success)
    } catch (error) { notify(String(error), true) }
    finally { setEmailTesting(false) }
  }
  const testWebhook = async (channel: WebhookChannel) => {
    setWebhookTesting(channel)
    try {
      const input = webhookForms[channel]
      const result = await window.desktop.testWebhook(channel, input.webhook || undefined, input.secret || undefined)
      if (result.success && result.settings) {
        setForm(result.settings)
        await onSave(result.settings)
        setWebhookForms((current) => ({ ...current, [channel]: { webhook: '', secret: '' } }))
      }
      notify(result.message, !result.success)
    } catch (error) { notify(String(error), true) }
    finally { setWebhookTesting(null) }
  }
  const addRoot = async () => {
    const root = await window.desktop.chooseDirectory()
    if (root && !form.workspaceRoots.includes(root)) setForm({ ...form, workspaceRoots: [...form.workspaceRoots, root] })
  }
  const chooseDefaultWorkspace = async () => {
    const root = await window.desktop.chooseDirectory()
    if (root) setForm({ ...form, defaultWorkspace: root, workspaceRoots: [...new Set([...form.workspaceRoots, root])] })
  }
  const emailCredential = credentials.find((item) => item.id === credentialId('email'))
  return <div className={embedded ? 'settings-page settings-page-embedded' : 'page-container settings-page'}>
    {!embedded && <PageHeader eyebrow="PREFERENCES" title="设置" description="管理通知、工作区权限和本地数据。" />}
    <div className="settings-layout"><nav className="settings-nav"><button className={`settings-nav-providers ${tab === 'providers' ? 'active' : ''}`} onClick={() => setTab('providers')}><Bot size={18} /><span>模型服务<small>百炼 / 腾讯云 / Kimi / 智谱 / 千帆 / Ollama</small></span><ChevronRight size={15} /></button><button className={tab === 'asr' ? 'active' : ''} onClick={() => setTab('asr')}><AudioLines size={18} /><span>语音识别<small>通义千问 / 火山 / 讯飞 / 本地 ASR</small></span><ChevronRight size={15} /></button><button className={tab === 'video' ? 'active' : ''} onClick={() => setTab('video')}><Film size={18} /><span>文生视频<small>通义万相 / 火山 Seedance</small></span><ChevronRight size={15} /></button><button className={tab === 'basic' ? 'active' : ''} onClick={() => setTab('basic')}><SlidersHorizontal size={18} /><span>基础设置<small>任务、显示与消息通知</small></span><ChevronRight size={15} /></button><button className={tab === 'connections' ? 'active' : ''} onClick={() => setTab('connections')}><Cable size={18} /><span>应用连接<small>企业系统与效率工具</small></span><ChevronRight size={15} /></button><button className={tab === 'security' ? 'active' : ''} onClick={() => setTab('security')}><ShieldCheck size={18} /><span>安全与权限<small>工作区、命令与审计</small></span><ChevronRight size={15} /></button><button className={tab === 'help' ? 'active' : ''} onClick={() => setTab('help')}><BookOpen size={18} /><span>安装与帮助<small>系统提示与凭证恢复</small></span><ChevronRight size={15} /></button><button className={tab === 'about' ? 'active' : ''} onClick={() => setTab('about')}><Settings2 size={18} /><span>关于产品<small>版本与功能介绍</small></span><ChevronRight size={15} /></button></nav>
      <section className="settings-content">
        {tab === 'providers' && <ProviderPanel notify={notify} onChanged={(list, active) => onProvidersChange?.(list, active)} />}
        {tab === 'asr' && <AsrPanel notify={notify} />}
        {tab === 'video' && <VideoPanel notify={notify} />}
        {tab === 'basic' && <>
          <div className="settings-section-header"><div><h2>基础设置</h2><p>配置任务执行与团队协作的默认参数。</p></div><span className="local-badge"><SlidersHorizontal size={13} />手动可调</span></div>
          <div className="setting-group"><h3><SlidersHorizontal size={17} />任务执行</h3><div className="form-grid compact-grid"><div className="form-field"><label>团队并发数（1–4）</label><input type="number" min="1" max="4" value={form.concurrency} onChange={(event) => setForm({ ...form, concurrency: Number(event.target.value) })} /><small className="field-help">团队模式下可同时执行的 Agent 数量。</small></div><div className="form-field"><label>工具调用次数上限（2–500）</label><input type="number" min="2" max="500" value={form.maxSteps} onChange={(event) => setForm({ ...form, maxSteps: Number(event.target.value) })} /><small className="field-help">每个 Agent 单次任务的最大工具步数，快速、均衡和极致模式均严格按此设置执行，默认 150。</small></div></div></div>
          <div className="setting-group"><h3><SlidersHorizontal size={17} />客户端显示</h3><div className="form-field"><label>客户端字号</label><select value={form.uiFontSize} onChange={(event) => setForm({ ...form, uiFontSize: event.target.value as AppSettings['uiFontSize'] })}><option value="standard">标准</option><option value="large">大</option><option value="xlarge">特大</option></select><small className="field-help">标准 110%、大 125%、特大 140%；放大客户端文字和界面控件，保存后立即生效。</small></div></div>
          <div className="setting-group"><h3><Keyboard size={17} />键盘快捷键</h3><p>所有常用操作都可以只用键盘完成。</p><div className="shortcut-grid">{[['新建任务', `${modKeyLabel()} N`], ['聚焦输入框', `${modKeyLabel()} K`], ['打开偏好设置', `${modKeyLabel()},`], ['切换左侧页面', `${modKeyLabel()} 1–8`], ['发送消息', 'Enter'], ['输入框内换行', 'Shift + Enter'], ['关闭弹窗', 'Esc']].map(([label, keys]) => <div key={label}><span>{label}</span><kbd>{keys}</kbd></div>)}</div></div>
          <div className="setting-group"><h3><SlidersHorizontal size={17} />文档排版</h3><div className="form-field"><label>生成文档字号</label><select value={form.documentFontScale} onChange={(event) => setForm({ ...form, documentFontScale: Number(event.target.value) })}><option value={1}>标准（100%）</option><option value={1.1}>较大（110%）</option><option value={1.25}>大（125%）</option><option value={1.5}>特大（150%）</option></select><small className="field-help">Word、Excel、PPT 和 PDF 统一按比例缩放，默认较大（110%）。</small></div></div>
          <div className="setting-group"><h3><CircleAlert size={17} />调试与诊断</h3><div className="setting-row"><div><strong>启用调试日志</strong><p>默认关闭。开启后，对话右侧显示本次会话的执行日志，错误日志会突出标识。</p></div><Toggle checked={form.debugLogging} onChange={(debugLogging) => setForm({ ...form, debugLogging })} /></div></div>
          <div className="setting-group"><h3><Mail size={17} />邮件通知</h3><p>定时任务执行结果将通过以下邮箱推送。授权码使用{keyStoreName()}加密保存，不会进入日志。</p>
            <div className="form-grid compact-grid"><div className="form-field"><label>SMTP 服务器</label><input value={form.email.smtpHost || ''} onChange={(event) => setForm({ ...form, email: { ...form.email, smtpHost: event.target.value } })} placeholder="smtp.qq.com / smtp.163.com / smtp.exmail.qq.com" /></div><div className="form-field"><label>端口</label><input type="number" value={form.email.smtpPort || 465} onChange={(event) => setForm({ ...form, email: { ...form.email, smtpPort: Number(event.target.value) } })} /></div></div>
            <div className="setting-row"><div><strong>使用 SSL/TLS 加密</strong><p>465 端口建议开启；587 端口可关闭使用 STARTTLS。</p></div><Toggle checked={form.email.secure} onChange={(secure) => setForm({ ...form, email: { ...form.email, secure } })} /></div>
            <div className="form-grid compact-grid"><div className="form-field"><label>邮箱账号</label><input value={form.email.user || ''} onChange={(event) => setForm({ ...form, email: { ...form.email, user: event.target.value } })} placeholder="you@example.com" /></div><div className="form-field"><label>发件人（可选）</label><input value={form.email.from || ''} onChange={(event) => setForm({ ...form, email: { ...form.email, from: event.target.value } })} placeholder="默认同邮箱账号" /></div></div>
            <div className="form-field"><label>邮箱授权码 {form.email.hasPassword && <span className="saved-label"><Check size={12} />已安全保存</span>}</label><div className="secret-input"><KeyRound size={17} /><input type="password" autoComplete="off" value={emailPassword} onChange={(event) => setEmailPassword(event.target.value)} placeholder={form.email.hasPassword ? '输入新授权码以替换，留空保持不变' : 'SMTP 授权码（非登录密码）'} />{form.email.hasPassword && <button title="清除已保存授权码" onClick={() => { setForm({ ...form, email: { ...form.email, hasPassword: false } }); setEmailPassword('') }}><X size={15} /></button>}</div><small className="field-help">在邮箱服务商处开启 SMTP 后获取的授权码，例如 QQ/163 邮箱的"客户端授权码"。</small></div>
            <div className="form-field"><label>默认收件人</label><input value={recipientsText} onChange={(event) => setRecipientsText(event.target.value)} placeholder="多个邮箱用逗号分隔，定时任务默认推送到这些邮箱" /></div>
            {onExpiryChange && <CredentialFields state={emailCredential} onExpiryChange={(expiresAt) => onExpiryChange({ kind: 'email', name: form.email.user || 'SMTP 邮箱' }, expiresAt)} />}
            <div className="settings-actions"><button className="secondary-button" disabled={emailTesting} onClick={() => void testEmail()}>{emailTesting ? <LoaderCircle size={15} className="spin" /> : <Mail size={15} />}{emailTesting ? '正在发送…' : '发送测试邮件'}</button><span className={`connection-status ${form.email.testedAt ? 'verified' : 'unverified'}`}>{form.email.testedAt ? '已连通，定时任务可选择' : '未测试，定时任务不可选择'}</span></div>
          </div>
          {(['dingtalk', 'feishu'] as const).map((channel) => {
            const config = form[channel]
            const label = channel === 'dingtalk' ? '钉钉机器人' : '飞书机器人'
            return <div className="setting-group notification-channel-settings" key={channel}><h3><WebhookIcon size={17} />{label}</h3><p>用于定时任务结果推送。测试会发送一条真实消息，成功后自动加密保存，并允许在定时任务中选择。</p>
              <div className="form-field"><label>机器人 Webhook {config.hasWebhook && <span className="saved-label"><Check size={12} />已加密保存</span>}</label><input type="password" autoComplete="off" value={webhookForms[channel].webhook} onChange={(event) => setWebhookForms((current) => ({ ...current, [channel]: { ...current[channel], webhook: event.target.value } }))} placeholder={config.hasWebhook ? '已保存，输入新 Webhook 可替换并重新测试' : channel === 'dingtalk' ? 'https://oapi.dingtalk.com/robot/send?access_token=…' : 'https://open.feishu.cn/open-apis/bot/v2/hook/…'} /></div>
              <div className="form-field"><label>签名密钥（可选）{config.hasSecret && <span className="saved-label"><Check size={12} />已加密保存</span>}</label><input type="password" autoComplete="off" value={webhookForms[channel].secret} onChange={(event) => setWebhookForms((current) => ({ ...current, [channel]: { ...current[channel], secret: event.target.value } }))} placeholder={config.hasSecret ? '已保存，输入新密钥可替换并重新测试' : '机器人启用签名校验时填写'} /></div>
              <div className="settings-actions"><button className="secondary-button" disabled={webhookTesting !== null} onClick={() => void testWebhook(channel)}>{webhookTesting === channel ? <LoaderCircle size={15} className="spin" /> : <PlugZap size={15} />}{webhookTesting === channel ? '正在测试…' : '测试并保存'}</button><span className={`connection-status ${config.testedAt ? 'verified' : 'unverified'}`}>{config.testedAt ? '已连通，定时任务可选择' : '未测试，定时任务不可选择'}</span></div>
            </div>
          })}
          <div className="settings-actions"><button className="primary-button" disabled={saving} onClick={() => void save()}><Check size={16} />保存基础设置</button></div>
        </>}
        {tab === 'connections' && <>
          <div className="settings-section-header"><div><h2>应用连接</h2><p>连接你常用的企业系统与效率工具，登录信息安全保存。</p></div><span className="local-badge"><LockKeyhole size={13} />加密保存并持续复用</span></div>
          <ConnectionsManager embedded servers={mcpServers} onChange={onMcpChange} notify={notify} credentials={credentials} onExpiryChange={onExpiryChange} />
        </>}
        {tab === 'security' && <>
          <div className="settings-section-header"><div><h2>安全与权限</h2><p>默认最小权限，所有能力都有明确边界。</p></div><span className="local-badge"><ShieldCheck size={13} />本地优先</span></div>
          <div className="setting-group"><h3><FolderLock size={17} />授权工作区</h3><p>以下目录用于工作区文件管理；Agent 默认仅访问当前工作区，访问其他目录会再次请求授权。路径穿越与符号链接逃逸会被阻止。</p><div className="default-workspace"><div><strong>新对话默认工作文件夹</strong><code title={form.defaultWorkspace}>{form.defaultWorkspace}</code><small>之后创建的对话都使用此目录；单个对话仍可在顶部单独修改。</small></div><button className="secondary-button small" onClick={() => void chooseDefaultWorkspace()}><FolderLock size={14} />选择文件夹</button></div><div className="root-list">{form.workspaceRoots.map((root, index) => <div key={root}><FolderLock size={15} /><span title={root}>{root}</span>{index > 0 && <button className="icon-button danger" onClick={() => setForm({ ...form, workspaceRoots: form.workspaceRoots.filter((item) => item !== root) })}><Trash2 size={14} /></button>}</div>)}</div><button className="secondary-button small" onClick={() => void addRoot()}><Plus size={14} />添加授权目录</button></div>
          <div className="setting-group"><h3><Settings2 size={17} />执行策略</h3><div className="setting-row"><div><strong>目录内命令自动执行</strong><p>授权目录内的 Shell、Python 和开发命令直接执行，不再逐项确认；临时文件仅放在当前任务工作区并自动清理。命令涉及授权目录之外的路径时才请求授权，危险命令仍会被拦截，{hasCommandSandbox() ? '系统沙箱始终限制命令可写目录。' : '本平台无内核级沙箱，由命令白名单、高风险拦截与工作区写入边界共同约束可写目录。'}</p></div></div><div className="setting-row"><div><strong>审计记录脱敏</strong><p>在本地工具审计中隐藏邮箱、令牌和常见敏感字段。</p></div><Toggle checked={form.redactPII} onChange={(redactPII) => setForm({ ...form, redactPII })} /></div></div>
          <div className="setting-group audit-group"><div><h3><FileKey size={17} />本地审计日志</h3><p>导出工具名称、参数摘要、执行状态和耗时，不包含模型 API Key。</p></div><button className="secondary-button" onClick={() => void onExportAudit()}><Download size={15} />导出审计</button></div>
          <div className="settings-actions"><button className="primary-button" disabled={saving} onClick={() => void save()}><Check size={16} />保存安全配置</button></div>
        </>}
        {tab === 'help' && <InstallHelp version={version} />}
        {tab === 'about' && <div className="about-panel"><div className="about-logo"><SparklesMark /></div><h2>AI <span>Mate</span></h2><p>你的全能 AI 办公伙伴 · {osDisplayName()}</p><span className="version-badge">Version {version}</span><div className="architecture-card product-features"><div className="features-header"><div><span className="features-eyebrow">PRODUCT CAPABILITIES</span><h3>产品功能介绍</h3></div><span className="features-count">四大核心能力</span></div><p className="features-intro">将智能问答、资料理解、文档生产、团队协作和自动化执行集中在同一工作空间。</p><div className="features-grid"><div className="feature-card feature-chat"><div className="feature-card-top"><span className="feature-icon"><Bot size={19} /></span><span className="feature-number">01</span></div><strong>资料理解与智能问答</strong><p>阅读文档、表格与图片，围绕你的资料完成问答、总结、翻译、重点提炼和内容分析。</p></div><div className="feature-card feature-docs"><div className="feature-card-top"><span className="feature-icon"><FileKey size={19} /></span><span className="feature-number">02</span></div><strong>办公文档与文件处理</strong><p>支持 Word、PPT、Excel、PDF 等常用格式的生成、编辑、内容提取与批量处理，并提供可直接使用的结果文件。</p></div><div className="feature-card feature-agents"><div className="feature-card-top"><span className="feature-icon"><Cable size={19} /></span><span className="feature-number">03</span></div><strong>AI 团队协作与技能扩展</strong><p>根据任务需要组合研究、分析、写作、开发与审查等专长，也可通过技能中心持续扩展更多办公能力。</p></div><div className="feature-card feature-security"><div className="feature-card-top"><span className="feature-icon"><ShieldCheck size={19} /></span><span className="feature-number">04</span></div><strong>自动化与安心使用</strong><p>支持定时任务和钉钉、邮箱、飞书结果通知；文件访问由你授权，重要操作可逐项确认，成果与任务记录清晰可查。</p></div></div></div><UpdatePanel version={version} /><div className="privacy-note"><LockKeyhole size={18} /><span>工作文件、会话与偏好设置保存在本机，仅在处理任务时访问你授权的内容。</span></div><button className="text-button" onClick={() => notify(`当前版本：AI Mate ${version}`)}><ExternalLink size={14} />查看当前版本</button></div>}
      </section>
    </div>
  </div>
}

function SparklesMark() {
  return <svg width="42" height="42" viewBox="0 0 42 42" fill="none" aria-hidden="true"><path d="M21 2L25.5 15.5L39 21L25.5 26.5L21 40L16.5 26.5L3 21L16.5 15.5L21 2Z" fill="white"/><path d="M33 3L34.5 7.5L39 9L34.5 10.5L33 15L31.5 10.5L27 9L31.5 7.5L33 3Z" fill="#DDD6FE"/></svg>
}
