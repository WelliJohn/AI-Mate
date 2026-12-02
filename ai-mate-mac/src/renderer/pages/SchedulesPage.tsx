/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useCallback, useEffect, useState } from 'react'
import { AlarmClock, BellRing, CalendarClock, Clock3, LoaderCircle, Mail, Play, Plus, Send, Trash2, Webhook as WebhookIcon } from 'lucide-react'
import type { AppSettings, ExecutionMode, NotificationChannel, ScheduledTask } from '@shared/types'
import { EXECUTION_MODE_PROFILES } from '@shared/data'
import { Modal, PageHeader, Toggle } from '../components/ui'
import { useConfirm } from '../components/ConfirmDialog'

interface Props {
  defaultWorkspace: string
  settings: AppSettings
  notify: (message: string, error?: boolean) => void
  onConfigureNotifications: (channel: NotificationChannel) => void
}

interface FormState {
  id?: string
  name: string
  prompt: string
  executionMode: ExecutionMode
  workspace: string
  timeHHmm: string
  recipientsText: string
  notificationChannel: NotificationChannel
  enabled: boolean
}

const channelMeta: Record<NotificationChannel, { name: string; action: string }> = {
  email: { name: '发送邮箱', action: '邮箱' },
  dingtalk: { name: '发送钉钉', action: '钉钉' },
  feishu: { name: '发送飞书', action: '飞书' },
}
const blankForm = (workspace: string): FormState => ({ name: '', prompt: '', executionMode: 'fast', workspace, timeHHmm: '09:00', recipientsText: '', notificationChannel: 'email', enabled: true })

export default function SchedulesPage({ defaultWorkspace, settings, notify, onConfigureNotifications }: Props) {
  const [tasks, setTasks] = useState<ScheduledTask[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState<FormState | null>(null)
  const [saving, setSaving] = useState(false)
  const [runningId, setRunningId] = useState<string | null>(null)
  const confirm = useConfirm()
  const load = useCallback(async () => {
    try { setTasks(await window.desktop.listSchedules()) }
    catch (error) { notify(String(error), true) }
    finally { setLoading(false) }
  }, [notify])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const timer = setInterval(() => { void window.desktop.listSchedules().then(setTasks).catch(() => undefined) }, 20000)
    return () => clearInterval(timer)
  }, [])
  const channelVerified = (channel: NotificationChannel) => channel === 'email'
    ? Boolean(settings.email.testedAt)
    : Boolean(settings[channel].hasWebhook && settings[channel].testedAt)
  const openEdit = (task: ScheduledTask) => setForm({ id: task.id, name: task.name, prompt: task.prompt, executionMode: task.executionMode, workspace: task.workspace, timeHHmm: task.timeHHmm, recipientsText: task.recipients.join(', '), notificationChannel: task.notificationChannel || 'email', enabled: task.enabled })
  const configureChannel = (channel: NotificationChannel) => {
    setForm(null)
    onConfigureNotifications(channel)
  }
  const chooseChannel = (channel: NotificationChannel) => {
    if (!form) return
    if (!channelVerified(channel)) {
      notify(`${channelMeta[channel].action}尚未测试连通，请先在通知渠道中完成连接测试`, true)
      configureChannel(channel)
      return
    }
    setForm({ ...form, notificationChannel: channel })
  }
  const save = async () => {
    if (!form) return
    if (!form.name.trim()) { notify('请填写任务名称', true); return }
    if (!form.prompt.trim()) { notify('请填写任务内容', true); return }
    if (!/^\d{1,2}:\d{2}$/.test(form.timeHHmm.trim())) { notify('触发时间格式应为 HH:mm，例如 09:00', true); return }
    if (!channelVerified(form.notificationChannel)) { configureChannel(form.notificationChannel); return }
    setSaving(true)
    try {
      const recipients = form.notificationChannel === 'email' ? form.recipientsText.split(/[,，\s]+/).map((item) => item.trim()).filter(Boolean) : []
      const saved = await window.desktop.saveSchedule({ id: form.id, name: form.name, prompt: form.prompt, executionMode: form.executionMode, mode: 'agent', workspace: form.workspace, timeHHmm: form.timeHHmm.trim(), recipients, notificationChannel: form.notificationChannel, enabled: form.enabled })
      setTasks(saved)
      setForm(null)
      notify(form.id ? '定时任务已更新' : '定时任务已创建，将按设定时间每天执行')
    } catch (error) { notify(String(error), true) }
    finally { setSaving(false) }
  }
  const remove = async (task: ScheduledTask) => {
    const ok = await confirm({
      title: '删除这个定时任务？',
      message: `「${task.name}」将不再按计划自动执行。`,
      detail: '已经生成的记录与文件不受影响，此操作不可撤销。',
      confirmLabel: '删除任务',
      danger: true,
    })
    if (!ok) return
    try { setTasks(await window.desktop.deleteSchedule(task.id)); notify('定时任务已删除') }
    catch (error) { notify(String(error), true) }
  }
  const toggle = async (task: ScheduledTask, enabled: boolean) => {
    try { setTasks(await window.desktop.toggleSchedule(task.id, enabled)) }
    catch (error) {
      notify(String(error), true)
      if (enabled && String(error).includes('测试')) onConfigureNotifications(task.notificationChannel || 'email')
    }
  }
  const runNow = async (task: ScheduledTask) => {
    if (runningId) return
    setRunningId(task.id)
    try {
      const result = await window.desktop.runScheduleNow(task.id)
      notify(result.message)
    } catch (error) {
      notify(String(error), true)
      if (String(error).includes('测试')) onConfigureNotifications(task.notificationChannel || 'email')
    } finally { setRunningId(null) }
  }
  const chooseWorkspace = async () => {
    if (!form) return
    const directory = await window.desktop.chooseDirectory()
    if (directory) setForm({ ...form, workspace: directory })
  }
  return <div className="page-container">
    <PageHeader eyebrow="AUTOMATION" title="定时任务" description="按设定时间每天自动执行任务，结果可发送到钉钉、邮箱或飞书；所选渠道必须已通过真实连接测试。" action={<button className="primary-button" onClick={() => setForm(blankForm(defaultWorkspace))}><Plus size={16} />新建定时任务</button>} />
    {loading ? <div className="loading-state"><LoaderCircle className="spin" size={22} />正在加载定时任务</div>
      : !tasks.length ? <div className="empty-state"><div><CalendarClock size={26} /></div><h3>还没有定时任务</h3><p>创建一个定时任务，例如“每天早上 9 点整理 AI 新闻并发送到钉钉”。</p><button className="primary-button" onClick={() => setForm(blankForm(defaultWorkspace))}><Plus size={15} />新建定时任务</button></div>
        : <div className="schedule-list">{tasks.map((task) => <article className="schedule-card" key={task.id}>
          <header className="schedule-card-head"><div className="schedule-icon"><AlarmClock size={20} /></div><div className="schedule-title"><h3>{task.name}</h3><span><Clock3 size={12} />每天 {task.timeHHmm} · {EXECUTION_MODE_PROFILES[task.executionMode]?.name || '快速'}模式</span></div><Toggle checked={task.enabled} label={`${task.enabled ? '停用' : '启用'}${task.name}`} onChange={(enabled) => void toggle(task, enabled)} /></header>
          <p className="schedule-prompt">{task.prompt}</p>
          <div className="schedule-meta"><span title={task.workspace}>工作区：{task.workspace}</span><span><BellRing size={11} />{channelMeta[task.notificationChannel || 'email'].name}</span>{(task.notificationChannel || 'email') === 'email' && <span><Mail size={11} />{task.recipients.length ? task.recipients.join('、') : '使用默认收件人'}</span>}</div>
          {task.lastRunAt && <div className={`schedule-last ${task.lastStatus === 'failed' ? 'failed' : ''}`}>上次执行：{new Date(task.lastRunAt).toLocaleString('zh-CN')} · {task.lastStatus === 'failed' ? '失败' : '成功'}{task.lastSummary ? ` · ${task.lastSummary}` : ''}</div>}
          <footer className="schedule-actions"><button className="secondary-button" disabled={runningId !== null} onClick={() => void runNow(task)}>{runningId === task.id ? <LoaderCircle size={13} className="spin" /> : <Play size={13} />}{runningId === task.id ? '正在执行…' : '立即执行'}</button><button className="secondary-button" onClick={() => openEdit(task)}>编辑</button><button className="skill-delete-button" onClick={() => void remove(task)}><Trash2 size={13} />删除</button></footer>
        </article>)}</div>}
    {form && <Modal title={form.id ? '编辑定时任务' : '新建定时任务'} subtitle="每天按设定时间自动执行，大模型整理后的结果推送到已验证渠道" onClose={() => setForm(null)} wide>
      <div className="form-field"><label>任务名称</label><input autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="例如：每日 AI 新闻推送" /></div>
      <div className="form-field"><label>任务内容（Agent 将按此执行）</label><textarea rows={6} value={form.prompt} onChange={(event) => setForm({ ...form, prompt: event.target.value })} placeholder="描述要让 Agent 完成的任务，例如：关注当天 AI 领域的重要动态，筛选 3–5 条有价值的信息并简要说明，整理后推送。" /><small className="field-help">发送大模型最终整理的正文，不包含执行日志；表格以 Markdown 文本发送，邮箱还会附上生成的结果文档。</small></div>
      <div className="form-grid"><div className="form-field"><label>重复</label><input value="每天" disabled /></div><div className="form-field"><label>触发时间（HH:mm）</label><input value={form.timeHHmm} onChange={(event) => setForm({ ...form, timeHHmm: event.target.value })} placeholder="09:00" /></div></div>
      <div className="form-grid"><div className="form-field"><label>执行模式</label><select value={form.executionMode} onChange={(event) => setForm({ ...form, executionMode: event.target.value as ExecutionMode })}>{Object.entries(EXECUTION_MODE_PROFILES).map(([id, profile]) => <option key={id} value={id}>{profile.name}</option>)}</select></div><div className="form-field"><label>有效期</label><input value="长期有效" disabled /></div></div>
      <div className="form-field"><label>工作区</label><div className="secret-input"><input value={form.workspace} onChange={(event) => setForm({ ...form, workspace: event.target.value })} /><button className="secondary-button" onClick={() => void chooseWorkspace()}>选择</button></div><small className="field-help">任务产出的文件将保存到该工作区的当天日期文件夹中。</small></div>
      <div className="form-field"><label>结果通知渠道</label><div className="schedule-notification-options">{(['dingtalk', 'email', 'feishu'] as const).map((channel) => <button type="button" key={channel} className={`${form.notificationChannel === channel ? 'selected' : ''} ${channelVerified(channel) ? 'verified' : 'unverified'}`} onClick={() => chooseChannel(channel)}>{channel === 'email' ? <Mail size={16} /> : <WebhookIcon size={16} />}<strong>{channelMeta[channel].name}</strong><small>{channelVerified(channel) ? '已连通' : '未测试 · 点击去连通'}</small></button>)}</div><small className="field-help">只有已测试通过的渠道才能选择；未测试渠道会跳转到工作台的通知设置。</small></div>
      {form.notificationChannel === 'email' && <div className="form-field"><label>收件人邮箱（可选，留空使用设置中的默认收件人）</label><input value={form.recipientsText} onChange={(event) => setForm({ ...form, recipientsText: event.target.value })} placeholder="多个邮箱用逗号分隔" /></div>}
      <div className="setting-row"><div><strong>启用此定时任务</strong><p>关闭后不再自动执行，可随时重新启用。</p></div><Toggle checked={form.enabled} onChange={(enabled) => setForm({ ...form, enabled })} /></div>
      <div className="modal-actions"><button className="secondary-button" onClick={() => setForm(null)}>取消</button><button className="primary-button" disabled={saving} onClick={() => void save()}><Send size={14} />{saving ? '保存中…' : '确定'}</button></div>
    </Modal>}
  </div>
}
