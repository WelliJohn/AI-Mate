/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { autoUpdater, type UpdateCheckResult, type UpdateInfo } from 'electron-updater'
import { app, BrowserWindow, ipcMain, shell } from 'electron'
import type { BuildTrust, UpdateState } from '../shared/types'
import { detectBuildTrust, portableUpdateNotice, releasePageUrl } from './services/update-policy'

// 应用内更新状态，渲染层通过 IPC 订阅。
export type { UpdateState }

let currentWindow: BrowserWindow | null = null
const state: UpdateState = { status: 'idle', message: '' }

let trust: BuildTrust | null = null
let trustPromise: Promise<BuildTrust> | null = null
let manualUpdate = false

function emit(): void {
  if (currentWindow && !currentWindow.isDestroyed()) {
    currentWindow.webContents.send('app:update-state', { ...state })
  }
}

function setState(patch: Partial<UpdateState>): void {
  Object.assign(state, patch)
  emit()
}

function normalizeReleaseNotes(info: UpdateInfo): string | undefined {
  const notes = info.releaseNotes
  if (!notes) return undefined
  if (typeof notes === 'string') return notes.trim() || undefined
  const merged = notes.map((item) => item.note || '').join('\n').trim()
  return merged || undefined
}

/** 解析当前构建的签名状态；只在首次调用时执行外部命令，之后复用结果。 */
function ensureTrust(): Promise<BuildTrust> {
  if (!trustPromise) {
    trustPromise = detectBuildTrust().then((info) => {
      trust = info
      manualUpdate = info.manualUpdate
      // 手动更新模式下绝不能留下「退出时自动安装」，否则退出应用会触发注定失败的安装。
      autoUpdater.autoInstallOnAppQuit = !info.manualUpdate
      setState({ mode: info.manualUpdate ? 'manual' : 'auto', unsigned: !info.signed })
      return info
    }).catch(() => {
      const fallback: BuildTrust = { platform: process.platform as BuildTrust['platform'], signed: false, adhoc: false, manualUpdate: false }
      trust = fallback
      trustPromise = Promise.resolve(fallback)
      return fallback
    })
  }
  return trustPromise
}

// 开发/未打包环境下 electron-updater 无更新元数据，直接跳过，避免噪声报错。
function isPackaged(): boolean {
  return app.isPackaged
}

function availableState(info: UpdateInfo): UpdateState {
  const downloadUrl = releasePageUrl(info.version)
  const patch: UpdateState = {
    status: 'available',
    message: '',
    version: info.version,
    releaseNotes: normalizeReleaseNotes(info),
    downloadUrl,
    mode: manualUpdate ? 'manual' : 'auto',
    unsigned: !trust?.signed,
  }
  if (manualUpdate) {
    patch.message = `发现新版本 ${info.version}。当前为未签名预览版，无法应用内安装；请打开发布页下载安装包覆盖安装。`
  } else {
    patch.message = `发现新版本 ${info.version}，可以下载更新。`
  }
  return patch
}

export function registerUpdater(getWindow: () => BrowserWindow | null): void {
  currentWindow = getWindow()
  // 不自动下载，先让用户确认；也不在启动时强制弹窗，由用户手动检查或启动后静默探测。
  // 默认关闭退出时安装，待签名检测确认为可自动更新后再打开。
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false

  void ensureTrust()

  autoUpdater.on('checking-for-update', () => setState({ status: 'checking', message: '正在检查更新…' }))
  autoUpdater.on('update-available', (info) => setState(availableState(info)))
  autoUpdater.on('update-not-available', (info) =>
    setState({ status: 'not-available', message: `当前已是最新版本 ${info.version}` }))
  autoUpdater.on('download-progress', (progress) =>
    setState({ status: 'downloading', message: `正在下载更新 ${Math.round(progress.percent)}%`, progress: progress.percent }))
  autoUpdater.on('update-downloaded', (info) =>
    setState({ status: 'downloaded', message: `新版本 ${info.version} 已就绪，重启后生效`, version: info.version, releaseNotes: normalizeReleaseNotes(info) }))
  autoUpdater.on('error', (error) =>
    setState({ status: 'error', message: error == null ? '更新检查失败' : (error as Error).message }))

  ipcMain.handle('app:build-trust', async (): Promise<BuildTrust> => ensureTrust())

  ipcMain.handle('app:open-release-page', async (_event, version?: string): Promise<void> => {
    await shell.openExternal(releasePageUrl(typeof version === 'string' ? version : undefined))
  })

  ipcMain.handle('app:check-update', async (): Promise<UpdateState> => {
    if (!isPackaged()) {
      return { status: 'not-available', message: '开发环境不检查更新' }
    }
    // Windows 绿色版无法就地升级：直接返回明确指引，避免下载后安装失败。
    const portableNotice = portableUpdateNotice()
    if (portableNotice) return { status: 'not-available', message: portableNotice }
    await ensureTrust()
    try {
      const result: UpdateCheckResult | null = await autoUpdater.checkForUpdates()
      if (!result) return { ...state }
      return { ...state }
    } catch (error) {
      const message = error instanceof Error ? error.message : '更新检查失败'
      setState({
        status: 'error',
        message: manualUpdate
          ? `${message}。可打开发布页手动下载新版安装包。`
          : message,
        downloadUrl: releasePageUrl(),
        mode: manualUpdate ? 'manual' : 'auto',
      })
      return { ...state }
    }
  })

  ipcMain.handle('app:download-update', async (): Promise<UpdateState> => {
    if (!isPackaged()) return { ...state }
    const portableNotice = portableUpdateNotice()
    if (portableNotice) return { status: 'not-available', message: portableNotice }
    await ensureTrust()
    if (manualUpdate) {
      // 未签名 / ad-hoc 的 macOS 构建下载后无法安装，直接引导到发布页，避免白等一次失败下载。
      setState({
        status: 'available',
        message: '当前为未签名预览版，无法应用内安装；请打开发布页下载安装包覆盖安装。',
        downloadUrl: releasePageUrl(state.version),
        mode: 'manual',
      })
      return { ...state }
    }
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
    if (manualUpdate || portableUpdateNotice()) return
    autoUpdater.quitAndInstall()
  })
}

// 启动后静默探测一次（仅检测、不下载、不弹窗，结果留在状态里供设置页展示）。
export async function silentlyCheckForUpdates(): Promise<void> {
  if (!isPackaged()) return
  if (portableUpdateNotice()) return
  await ensureTrust()
  autoUpdater.checkForUpdates().catch(() => {
    // 离线或网络受限环境静默失败，不打扰用户。
  })
}
