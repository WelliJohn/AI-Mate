/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { BrowserWindow, Notification } from 'electron'
import path from 'node:path'

export interface ScheduleFailureNotice {
  taskName: string
  reason: string
  /** 区分任务本身失败与执行成功但结果推送失败。 */
  stage: 'run' | 'delivery'
}

/**
 * 定时任务失败的系统级触达：窗口未聚焦或最小化时，用户也能在 macOS 通知中心看到。
 * 点击通知聚焦主窗口并跳转到定时任务页；不支持系统通知时静默降级（渲染端仍有 toast）。
 */
export class ScheduleNotificationService {
  constructor(private getWindow: () => BrowserWindow | null) {}

  notifyFailure(notice: ScheduleFailureNotice): void {
    const title = notice.stage === 'delivery' ? `「${notice.taskName}」结果推送失败` : `定时任务「${notice.taskName}」执行失败`
    const body = notice.reason.slice(0, 160) || '请打开 AI Mate 查看详情'
    try {
      if (!Notification.isSupported()) return
      const notification = new Notification({
        title,
        body,
        silent: false,
        ...(process.platform === 'darwin' ? {} : { icon: path.join(process.resourcesPath || '', 'icon.png') }),
      })
      notification.on('click', () => this.focusSchedules())
      notification.show()
    } catch {
      // 系统通知不可用时不影响定时任务主流程。
    }
  }

  private focusSchedules(): void {
    const win = this.getWindow()
    if (!win || win.isDestroyed()) return
    if (win.isMinimized()) void win.restore()
    win.show()
    win.focus()
    win.webContents.send('schedule:focus', {})
  }
}
