/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { autoUpdater, type UpdateCheckResult } from 'electron-updater'
import { app, BrowserWindow, ipcMain } from 'electron'
import type { UpdateState } from '../shared/types'
import { portableUpdateNotice } from './services/update-policy'

// 应用内更新状态，渲染层通过 IPC 订阅。
export type { UpdateState }

let currentWindow: BrowserWindow | null = null
const state: UpdateState = { status: 'idle', message: '' }

function emit(): void {
  if (currentWindow && !currentWindow.isDestroyed()) {
    currentWindow.webContents.send('app:update-state', { ...state })
  }
}

function setState(patch: Partial<UpdateState>): void {
  Object.assign(state, patch)
  emit()
}

// 开发/未打包环境下 electron-updater 无更新元数据，直接跳过，避免噪声报错。
function isPackaged(): boolean {
  return app.isPackaged
}

export function registerUpdater(getWindow: () => BrowserWindow | null): void {
  currentWindow = getWindow()
  // 不自动下载，先让用户确认；也不在启动时强制弹窗，由用户手动检查或启动后静默探测。
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true

  autoUpdater.on('checking-for-update', () => setState({ status: 'checking', message: '正在检查更新…' }))
  autoUpdater.on('update-available', (info) =>
    setState({ status: 'available', message: `发现新版本 ${info.version}`, version: info.version }))
  autoUpdater.on('update-not-available', (info) =>
    setState({ status: 'not-available', message: `当前已是最新版本 ${info.version}` }))
  autoUpdater.on('download-progress', (progress) =>
    setState({ status: 'downloading', message: `正在下载更新 ${Math.round(progress.percent)}%`, progress: progress.percent }))
  autoUpdater.on('update-downloaded', (info) =>
    setState({ status: 'downloaded', message: `新版本 ${info.version} 已就绪，重启后生效`, version: info.version }))
  autoUpdater.on('error', (error) =>
    setState({ status: 'error', message: error == null ? '更新检查失败' : (error as Error).message }))

  ipcMain.handle('app:check-update', async (): Promise<UpdateState> => {
    if (!isPackaged()) {
      return { status: 'not-available', message: '开发环境不检查更新' }
    }
    // Windows 绿色版无法就地升级：直接返回明确指引，避免下载后安装失败。
    const portableNotice = portableUpdateNotice()
    if (portableNotice) return { status: 'not-available', message: portableNotice }
    try {
      const result: UpdateCheckResult | null = await autoUpdater.checkForUpdates()
      if (!result) return { ...state }
      return { ...state }
    } catch (error) {
      const message = error instanceof Error ? error.message : '更新检查失败'
      setState({ status: 'error', message })
      return { ...state }
    }
  })

  ipcMain.handle('app:download-update', async (): Promise<UpdateState> => {
    if (!isPackaged()) return { ...state }
    const portableNotice = portableUpdateNotice()
    if (portableNotice) return { status: 'not-available', message: portableNotice }
    try {
      await autoUpdater.downloadUpdate()
    } catch (error) {
      const message = error instanceof Error ? error.message : '更新下载失败'
      setState({ status: 'error', message })
    }
    return { ...state }
  })

  ipcMain.handle('app:quit-and-install', (): void => {
    if (!isPackaged()) return
    if (portableUpdateNotice()) return
    autoUpdater.quitAndInstall()
  })
}

// 启动后静默探测一次（仅检测、不下载、不弹窗，结果留在状态里供设置页展示）。
export function silentlyCheckForUpdates(): void {
  if (!isPackaged()) return
  if (portableUpdateNotice()) return
  autoUpdater.checkForUpdates().catch(() => {
    // 离线或网络受限环境静默失败，不打扰用户。
  })
}
