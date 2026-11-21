import { app, BrowserWindow, shell } from 'electron'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rename, unlink } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import type { AppSettings, AppUpdateInfo, AppUpdateState, AppUpdateProgress } from '../../shared/types'
import { normalizeAiMateUrls } from './ai-mate'

const EMPTY_PROGRESS: AppUpdateProgress = { percent: 0, bytesPerSecond: 0, total: 0, transferred: 0 }
const CHECK_INTERVAL = 4 * 60 * 60 * 1000

function detectArch(): string {
  // Electron 的 process.arch 为当前应用架构；Windows 仅构建 x64，arm64 走 x64 模拟时也归一到 x64。
  return process.arch === 'arm64' ? 'arm64' : 'x64'
}

/**
 * Windows 客户端自更新状态机。
 * 不依赖 electron-updater，统一走服务端 /app-update/check：
 * 检查 -> 下载（带进度 + SHA-256 校验）-> 调用 NSIS 安装包/资源管理器安装。
 * 强制更新由渲染层根据 forceUpdate 控制弹窗不可关闭。
 */
export class WindowsUpdateManager {
  private state: AppUpdateState
  private info?: AppUpdateInfo
  private timer?: NodeJS.Timeout
  private downloading?: Promise<void>
  private downloadedPath?: string

  constructor(private readonly getWindow: () => BrowserWindow | null) {
    this.state = {
      phase: 'idle',
      currentVersion: app.getVersion(),
      forceUpdate: false,
      progress: { ...EMPTY_PROGRESS },
      revision: 0,
    }
  }

  private send(event: { type: 'state'; state: AppUpdateState }): void {
    const window = this.getWindow()
    if (window && !window.isDestroyed()) window.webContents.send('app:update-event', event)
  }

  private patch(patch: Partial<AppUpdateState>): void {
    this.state = { ...this.state, ...patch, revision: this.state.revision + 1 }
    this.send({ type: 'state', state: this.getState() })
  }

  getState(): AppUpdateState {
    return { ...this.state, progress: { ...this.state.progress } }
  }

  start(getSettings: () => AppSettings): void {
    this.stop()
    const check = () => {
      const settings = getSettings()
      if (settings.cloud.loggedInAt) void this.check(settings, false).catch(() => undefined)
    }
    check()
    this.timer = setInterval(check, CHECK_INTERVAL)
    this.timer.unref()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
  }

  async check(settings: AppSettings, _manual: boolean): Promise<AppUpdateInfo> {
    this.patch({ phase: 'checking', checkedAt: Date.now(), message: undefined })
    try {
      const { apiBase } = normalizeAiMateUrls(settings.cloud.serverUrl)
      const url = new URL(`${apiBase}/app-update/check`)
      url.searchParams.set('platform', 'windows')
      url.searchParams.set('arch', detectArch())
      url.searchParams.set('version', app.getVersion())

      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 20000)
      let payload: { code: number; msg?: string; data: AppUpdateInfo }
      try {
        const response = await fetch(url.toString(), { signal: controller.signal })
        payload = await response.json()
      } finally {
        clearTimeout(timeout)
      }
      if (payload.code !== 200) throw new Error(payload.msg || '检查更新失败')
      const info = payload.data
      this.info = info

      if (!info.hasUpdate) {
        this.patch({ phase: 'up-to-date', latestVersion: undefined, forceUpdate: false, message: undefined })
        return info
      }
      this.patch({
        phase: 'available',
        latestVersion: info.latestVersion,
        releaseNotes: info.releaseNotes,
        forceUpdate: info.forceUpdate === 1,
        progress: { ...EMPTY_PROGRESS },
        message: undefined,
      })
      return info
    } catch (error) {
      const message = error instanceof Error ? error.message : '检查更新失败'
      this.patch({ phase: 'error', message })
      throw error
    }
  }

  async download(): Promise<void> {
    if (this.downloading) return this.downloading
    if (!this.info?.hasUpdate || !this.info.downloadUrl) {
      throw new Error('暂无可下载的更新，请先检查更新')
    }
    const info = this.info
    this.patch({ phase: 'downloading', progress: { ...EMPTY_PROGRESS }, message: undefined })

    const task = this.performDownload(info)
    this.downloading = task
    try {
      await task
      this.patch({ phase: 'downloaded', downloadedAt: Date.now(), downloadedFile: this.downloadedPath })
    } catch (error) {
      const message = error instanceof Error ? error.message : '下载失败'
      this.patch({ phase: 'error', message })
      throw error
    } finally {
      this.downloading = undefined
    }
  }

  private async performDownload(info: AppUpdateInfo): Promise<void> {
    const dir = path.join(app.getPath('userData'), 'updates')
    await mkdir(dir, { recursive: true })
    const finalName = info.fileName || `AI-Mate-${info.latestVersion || 'update'}.exe`
    const finalPath = path.join(dir, finalName)
    const tmpPath = `${finalPath}.part`

    const controller = new AbortController()
    const response = await fetch(info.downloadUrl as string, { signal: controller.signal })
    if (!response.ok || !response.body) {
      throw new Error(`下载失败：HTTP ${response.status}`)
    }
    const total = Number(response.headers.get('content-length')) || info.fileSize || 0
    const hash = createHash('sha256')
    let transferred = 0
    const startedAt = Date.now()

    const readable = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0])
    readable.on('data', (chunk: Buffer) => {
      transferred += chunk.length
      hash.update(chunk)
      const elapsed = Math.max(1, Date.now() - startedAt) / 1000
      const percent = total > 0 ? Math.min(100, (transferred / total) * 100) : 0
      this.patch({
        phase: 'downloading',
        progress: {
          percent,
          bytesPerSecond: Math.round(transferred / elapsed),
          total,
          transferred,
        },
      })
    })

    await pipeline(readable, createWriteStream(tmpPath))

    if (info.sha256) {
      const actual = hash.digest('hex')
      if (actual.toLowerCase() !== info.sha256.toLowerCase()) {
        await unlink(tmpPath).catch(() => undefined)
        throw new Error('安装包完整性校验失败（SHA-256 不一致），已阻止安装，请重新下载')
      }
    }
    await rename(tmpPath, finalPath)
    this.downloadedPath = finalPath
  }

  async install(): Promise<void> {
    if (!this.downloadedPath) throw new Error('安装包尚未下载完成')
    const filePath = this.downloadedPath
    const lower = filePath.toLowerCase()
    if (lower.endsWith('.exe') || lower.endsWith('.msi')) {
      // NSIS 安装包：detached 启动安装向导，随后退出当前应用，安装完成后由安装器重新启动。
      const error = await shell.openPath(filePath)
      if (error) throw new Error(error)
      setTimeout(() => app.quit(), 300)
    } else {
      // zip 等非可执行包：打开所在目录，由用户手动解压替换。
      shell.showItemInFolder(filePath)
    }
  }
}
