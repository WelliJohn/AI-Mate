/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, Menu, screen, shell, ipcMain } from 'electron'
import type { RunEvent } from '../shared/types'
import { Store } from './services/store'
import type { ModelUsageHandler } from './agent/model'
import { McpManager } from './services/mcp'
import { AgentOrchestrator } from './agent/orchestrator'
import { registerCoreIpc } from './services/ipc'
import { registerExtensionIpc } from './services/extensions'
import { TaskScheduler } from './services/scheduler'
import { ScheduleNotificationService } from './services/schedule-notifications'
import { runScheduledTask } from './services/schedule-runner'
import { sendScheduleEmail } from './services/mailer'
import { assertNotificationVerified, sendScheduleWebhook } from './services/notifications'
import { CredentialManager, isCredentialAuthError } from './services/credentials'
import { PermissionDialogManager } from './services/permission-dialog'
import { decryptSecret, isCredentialDecryptError } from './services/safe-vault'
import { ProviderStore, initProviderVault } from './providers/provider-store'
import { registerProviderIpc } from './providers/provider-ipc'
import { migrateLegacyProviders } from './providers/migration'
import { AsrStore, initAsrVault } from './asr/asr-store'
import { AsrService } from './asr/asr-service'
import { MeetingStore } from './meeting/meeting-store'
import { MeetingService } from './meeting/meeting-service'
import { VideoProviderStore, initVideoVault } from './video/video-provider-store'
import { VideoStore } from './video/video-store'
import { VideoService } from './video/video-service'
import { registerVideoIpc, registerVideoProtocol } from './services/video-ipc'
import {
  registerAsrIpc,
  registerMeetingIpc,
  registerMeetingMediaPermissions,
  registerMeetingProtocol,
  registerMeetingScheme,
} from './services/meeting-ipc'
import { registerUpdater, silentlyCheckForUpdates } from './updater'
import { createAppLogger, installGlobalErrorCapture, type AppLogger } from './services/app-logger'
import { installIpcGuard } from './services/ipc-guard'
import { createModelClientPool } from './agent/model-pool'

let mainWindow: BrowserWindow | null = null
let mcp: McpManager | undefined
let appLogger: AppLogger | undefined

// macOS 应用菜单（关于 / 退出 …）由系统按应用名生成；显式固定产品名，dev 与打包版一致。
// 数据目录固定为 AI Mate，跨升级保留本地工作区与配置。
app.setName('AI Mate')
// 会议音频自定义协议必须在 app ready 前登记为特权 scheme，否则 <audio> 回放与 Range seek 会被拦截。
registerMeetingScheme()
// Windows 通知与任务栏归组依赖 AppUserModelID；与 electron-builder 的 appId 对齐，
// 不设置时通知会落到默认 AUMID，点击归组与「固定到任务栏」标识不可靠。
if (process.platform === 'win32') app.setAppUserModelId('com.aimate.app')
const isMac = process.platform === 'darwin'

/** Windows/Linux 窗口与任务栏图标；打包后在 resources/icon.png，开发态在项目 resources/。 */
function windowIconPath(): string | undefined {
  const candidate = path.join(process.resourcesPath || path.resolve(__dirname, '../../resources'), 'icon.png')
  return fs.existsSync(candidate) ? candidate : undefined
}

function createWindow(): void {
  // 根据屏幕可用区域自适应初始尺寸，并兼容 13" 小屏与 Windows 平台。
  const primary = screen.getPrimaryDisplay().workAreaSize
  // 截图模式允许通过环境变量指定精确尺寸，用于响应式验证。
  const shotW = Number(process.env.SHOT_WIDTH || 0)
  const shotH = Number(process.env.SHOT_HEIGHT || 0)
  const width = shotW || Math.min(1440, Math.max(940, primary.width - 80))
  const height = shotH || Math.min(920, Math.max(640, primary.height - 80))
  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: shotW ? Math.min(shotW, 880) : 880,
    minHeight: shotH ? Math.min(shotH, 600) : 600,
    show: false,
    title: 'AI Mate',
    backgroundColor: '#f7f8fc',
    // macOS 使用内嵌红绿灯；Windows/Linux 回退到系统标题栏，避免无窗口控件。
    ...(isMac
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 18, y: 18 } }
      : { titleBarStyle: 'default' as const, icon: windowIconPath() }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  })
  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => { mainWindow = null })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== mainWindow?.webContents.getURL()) event.preventDefault()
  })
  if (process.env.VITE_DEV_SERVER_URL) void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL)
  else void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  if (process.argv.includes('--screenshot')) {
    // 可选：截图时铺满整屏，绕过 workArea 高度限制，展示更多折叠内容（仅截图模式）。
    if (process.env.SHOT_FULLSCREEN === '1') mainWindow.fullScreen = true
    mainWindow.once('ready-to-show', () => mainWindow?.show())
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          // 可选：截图前自动打开模型服务设置弹层（仅截图模式）。
          if (process.env.SHOT_OPEN_PROVIDERS === '1') {
            await mainWindow!.webContents.executeJavaScript(
              'document.querySelector(\'.provider-status-link\')?.click()',
            )
            await new Promise((resolve) => setTimeout(resolve, 1200))
          }
          // 可选：截图前把弹层内容滚动到指定位置（仅截图模式），用于展示首屏之外的区域。
          if (process.env.SHOT_SCROLL) {
            const scrollTop = Number(process.env.SHOT_SCROLL) || 0
            await mainWindow!.webContents.executeJavaScript(
              `document.querySelector('.settings-page-embedded')?.scrollTo(0, ${scrollTop})`,
            )
            await new Promise((resolve) => setTimeout(resolve, 400))
          }
          // 可选：截图前切换到指定工作区（例如 meetings / videos），用于生成 README 截图。
          if (process.env.SHOT_VIEW) {
            const view = JSON.stringify(process.env.SHOT_VIEW)
            await mainWindow!.webContents.executeJavaScript(
              `(() => { const target = document.querySelector('.nav-button[data-view=' + ${view} + ']'); if (target instanceof HTMLElement) { target.click(); return true } return false })()`,
            )
            await new Promise((resolve) => setTimeout(resolve, 1000))
          }
          // 可选：选中列表第一条记录，展示详情区域（仅截图模式）。
          if (process.env.SHOT_SELECT_FIRST === '1') {
            await mainWindow!.webContents.executeJavaScript(
              `(() => { const target = document.querySelector('.meeting-list-item, .video-list-item'); if (target instanceof HTMLElement) { target.click(); return true } return false })()`,
            )
            await new Promise((resolve) => setTimeout(resolve, 1200))
          }
          // 可选：把会议详情切到「会议纪要」标签页（仅截图模式）。
          if (process.env.SHOT_MEETING_TAB === 'minutes') {
            await mainWindow!.webContents.executeJavaScript(
              `(() => { const tabs = document.querySelectorAll('.meeting-tabs button'); const target = tabs[1]; if (target instanceof HTMLElement) { target.click(); return true } return false })()`,
            )
            await new Promise((resolve) => setTimeout(resolve, 500))
          }
          // 截图前把指针移出内容区，并清除焦点环，避免 hover / focus 高亮进入画面（仅截图模式）。
          mainWindow!.webContents.sendInputEvent({ type: 'mouseMove', x: 8, y: 8 })
          await mainWindow!.webContents.executeJavaScript(
            '(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); return true })()',
          )
          await new Promise((resolve) => setTimeout(resolve, 200))
          const target = process.env.SHOT_OUT || path.join(app.getPath('temp'), 'aimate-onboarding.png')
          const image = await mainWindow!.webContents.capturePage()
          await fs.promises.writeFile(target, image.toPNG())
          console.log('SCREENSHOT_DONE ' + target)
          app.exit(0)
        } catch (error) {
          console.error('SCREENSHOT_FAILED ' + (error instanceof Error ? error.message : String(error)))
          app.exit(1)
        }
      }, 3200)
    })
  }
  if (process.argv.includes('--smoke-test')) {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        if (!process.env.AIMATE_SMOKE_VIEW) {
          setTimeout(() => mainWindow?.webContents.send('permission:request', { id: 'smoke-permission', kind: 'operation', target: 'shell_exec', operation: '## 授权测试\n\n| 项目 | 结果 |\n|---|---|\n| Markdown | 正常 |\n\n```bash\necho authorized\n```', detail: '界面冒烟测试授权请求' }), 500)
        }
        const finish = (ok: boolean, detail: string) => {
          if (ok) console.log('SMOKE_TEST_OK')
          else console.error('SMOKE_TEST_FAILED: ' + detail)
          app.exit(ok ? 0 : 1)
        }
        // 第一步：纯 DOM 探针（同步、不触碰 IPC，验证渲染层与 contextBridge 已就绪）。
        mainWindow?.webContents.executeJavaScript(`JSON.stringify({
          hasDesktop: Boolean(window.desktop),
          shell: Boolean(document.querySelector('.app-shell')),
          loading: Boolean(document.querySelector('.app-loading')),
        })`).then(() => mainWindow?.webContents.executeJavaScript(`window.desktop.getBootstrap()
            .then((b) => JSON.stringify({ ok: true, providers: Array.isArray(b.providers), shell: Boolean(document.querySelector('.app-shell')), noLogin: !document.querySelector('.login-page') }))
            .catch((e) => JSON.stringify({ ok: false, error: String(e && e.message ? e.message : e) }))`)
        ).then(async (result) => {
          const checks = JSON.parse(String(result)) as Record<string, unknown>
          // bootstrap 返回后 React 还要再渲染一次才会挂上 app-shell；
          // 打包版首次启动可能更慢，这里轮询等待，避免误报冒烟失败。
          let shellReady = false
          for (let attempt = 0; attempt < 20 && checks.ok === true; attempt += 1) {
            shellReady = Boolean(await mainWindow?.webContents.executeJavaScript('Boolean(document.querySelector(".app-shell"))'))
            if (shellReady) break
            await new Promise((resolve) => setTimeout(resolve, 250))
          }
          finish(checks.ok === true && shellReady && checks.noLogin === true, String(result))
        }).catch((error) => {
          finish(false, error instanceof Error ? error.message : String(error))
        })
      }, 1500)
    })
  }
}

// 固定用户数据目录名，保证后续升级时本地工作区、设置与凭证持续保留在同一位置。
if (!process.argv.some((argument) => argument.startsWith('--user-data-dir'))) {
  app.setPath('userData', path.join(app.getPath('appData'), 'AI Mate'))
}

app.whenReady().then(async () => {
  const userData = app.getPath('userData')
  // 本地日志：脱敏 + AES-256-GCM 加密落盘；全局异常（uncaught / unhandledRejection）也进同一份日志。
  appLogger = createAppLogger({ dir: path.join(userData, 'logs') })
  installGlobalErrorCapture(appLogger, { label: 'main' })
  // IPC 来源守卫必须先于任何通道注册，覆盖全部 handle/on 通道。
  installIpcGuard(ipcMain, { allowedUrlPrefixes: process.env.VITE_DEV_SERVER_URL ? [process.env.VITE_DEV_SERVER_URL] : [] })
  const store = new Store(userData)
  const credentials = new CredentialManager(store, (states) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('credential:event', states)
  })
  // 模型服务注册表：Key 经系统密钥箱加密；迁移旧版云端网关 / Ollama 配置。
  initProviderVault(userData)
  const providers = new ProviderStore(userData)
  // 语音识别服务注册表与本地会议存储相互独立，Key / Secret 同样走系统密钥箱。
  initAsrVault(userData)
  const asrStore = new AsrStore(userData)
  const asrService = new AsrService(asrStore)
  // 文生视频服务注册表与本地视频存储；API Key 同样走系统密钥箱。
  initVideoVault(userData)
  const videoProviders = new VideoProviderStore(userData)
  const videoStore = new VideoStore(userData)
  const videoService = new VideoService({
    store: videoStore,
    providers: videoProviders,
    logger: { warn: (message, error) => appLogger?.warn(message, error) },
  })
  const meetingStore = new MeetingStore(userData)
  try {
    migrateLegacyProviders(userData, providers, decryptSecret)
  } catch (error) {
    console.error('[providers] 旧配置迁移失败（已忽略）:', error)
    appLogger?.warn('[providers] 旧配置迁移失败（已忽略）', error)
  }
  // 把激活 provider 同步为既有 Agent 管线消费的 provider 镜像。
  // 未签名预览版更新后系统密钥箱可能无法解密旧密文，此时保留已保存的设置，等用户重填 Key。
  const syncActiveProviderToSettings = () => {
    try {
      const resolved = providers.resolveActiveSettings()
      if (resolved) store.syncActiveProvider(resolved.settings)
    } catch (error) {
      if (isCredentialDecryptError(error)) {
        appLogger?.warn('[providers] 模型 API Key 无法解密，等待用户在设置中重新填写', error)
        return
      }
      throw error
    }
  }
  syncActiveProviderToSettings()
  mcp = new McpManager({
    onSuccess: (server) => credentials.markValid({ kind: 'mcp', resourceId: server.id, name: server.name }),
    onError: (server, error) => {
      const reference = { kind: 'mcp' as const, resourceId: server.id, name: server.name }
      if (isCredentialDecryptError(error)) credentials.markInvalid(reference, error)
      else if (isCredentialAuthError(error)) credentials.markAuthError(reference, error)
    },
  })
  const emit = (event: RunEvent) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('agent:event', event)
  }
  // ModelClient 连接池：同配置复用实例，避免每次补全都重新建连并解密钥匙串。
  const modelPool = createModelClientPool({
    resolve: () => {
      try {
        const resolved = providers.resolveActiveSettings()
        // 每次取最新激活镜像，保证用户在设置中切换后立即生效。
        if (resolved) store.syncActiveProvider(resolved.settings)
        return resolved
      } catch (error) {
        if (isCredentialDecryptError(error)) {
          credentials.markInvalid({ kind: 'model', name: providers.active()?.name || '模型服务' }, error)
        }
        throw error
      }
    },
    onAuthFailure: (settings, message) => credentials.markAuthError({ kind: 'model', name: settings.name }, message),
    onSuccess: (settings) => credentials.markValid({ kind: 'model', name: settings.name }),
  })
  const modelFactory = (onUsage?: ModelUsageHandler) => modelPool.acquire(onUsage)
  const meetings = new MeetingService({
    store: meetingStore,
    asr: asrService,
    modelFactory: () => modelFactory(),
    logger: { warn: (message, error) => appLogger?.warn(message, error) },
  })
  meetings.resumePending()
  videoService.resumePending()
  const permissionDialogs = new PermissionDialogManager(() => mainWindow)
  const orchestrator = new AgentOrchestrator(store, mcp, modelFactory, emit, (request) => permissionDialogs.prompt(request))
  const scheduleNotifications = new ScheduleNotificationService(() => mainWindow)
  const scheduler = new TaskScheduler({
    store,
    runTask: (task) => runScheduledTask(store, orchestrator, task),
    sendResult: async (task, result) => {
      const settings = store.getSettings()
      const channel = task.notificationChannel || 'email'
      assertNotificationVerified(settings, channel)
      const resultText = result.text.trim()
      const attachmentList = result.attachments.length
        ? '\n\n**结果文件**\n' + result.attachments.map((file) => '- ' + file.name).join('\n')
        : ''
      if (!resultText && !result.attachments.length) throw new Error('大模型未生成可推送的文本或文档结果')
      if (channel === 'email') {
        const email = settings.email
        let password = ''
        try {
          if (email.passwordEncrypted) password = decryptSecret(email.passwordEncrypted, '邮箱授权码')
        } catch (error) {
          if (isCredentialDecryptError(error)) credentials.markInvalid({ kind: 'email', name: email.user || 'SMTP 邮箱' }, error)
          throw error
        }
        try {
          await sendScheduleEmail(email, password, {
            subject: '【AI Mate 定时任务】' + task.name,
            text: (resultText || '大模型已整理并生成本次结果文档，请查收附件。') + attachmentList,
            recipients: task.recipients.length ? task.recipients : undefined,
            attachments: result.attachments,
          })
          credentials.markValid({ kind: 'email', name: email.user || 'SMTP 邮箱' })
        } catch (error) {
          if (isCredentialAuthError(error)) credentials.markAuthError({ kind: 'email', name: email.user || 'SMTP 邮箱' }, error)
          throw error
        }
        return
      }
      if (!resultText) throw new Error('大模型未生成可推送的文本结果，请要求任务输出文本摘要，或改用邮箱接收结果文档')
      const config = settings[channel]
      const webhook = decryptSecret(config.webhookEncrypted, '机器人 Webhook')
      const secret = decryptSecret(config.secretEncrypted, '机器人签名密钥')
      await sendScheduleWebhook(channel, config, webhook, secret, {
        subject: '【AI Mate 定时任务】' + task.name,
        text: resultText + attachmentList,
      })
    },
    onFailure: (task, reason, stage) => scheduleNotifications.notifyFailure({ taskName: task.name, reason, stage }),
  })
  scheduler.start()
  const context = { store, mcp, orchestrator, modelFactory, scheduler, credentials, permissionDialogs, getWindow: () => mainWindow, providers }
  registerCoreIpc(context)
  registerExtensionIpc(context)
  registerProviderIpc({ providers, audit: (entry) => store.audit(entry) })
  registerAsrIpc(ipcMain, { asrStore, asr: asrService })
  registerMeetingIpc(ipcMain, { meetings, meetingStore, asrStore, asr: asrService, getWindow: () => mainWindow })
  registerMeetingProtocol(meetingStore)
  registerVideoIpc(ipcMain, { videos: videoService, videoStore, videoProviders, getWindow: () => mainWindow })
  registerVideoProtocol(videoStore)
  registerMeetingMediaPermissions(() => mainWindow)
  registerUpdater(() => mainWindow)
  credentials.start()
  createWindow()
  silentlyCheckForUpdates()
  // macOS 由系统生成应用菜单；Windows/Linux 显式补齐 文件/编辑/视图/窗口/帮助 菜单，
  // 并注册与渲染层 ⌘/Ctrl 快捷键一致的加速器，保证 Ctrl+N、Ctrl+, 等有菜单兜底。
  if (isMac) {
    const macTemplate: Electron.MenuItemConstructorOptions[] = [
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' },
    ]
    Menu.setApplicationMenu(Menu.buildFromTemplate(macTemplate))
  } else {
    // Windows 的 role 菜单项默认使用 Chromium 的英文文案（Undo / Cut / Zoom In…），
    // 与 mac 由系统本地化的中文菜单不一致；这里显式给出中文标签与快捷键，
    // 保证两个平台看到的菜单名称、加速键完全对齐。
    const winTemplate: Electron.MenuItemConstructorOptions[] = [
      {
        label: '文件',
        submenu: [
          { label: '新建任务', accelerator: 'Ctrl+N', click: () => mainWindow?.webContents.send('menu:new-task') },
          { type: 'separator' },
          { label: '退出', accelerator: 'Alt+F4', click: () => app.quit() },
        ],
      },
      {
        label: '编辑',
        submenu: [
          { label: '撤销', role: 'undo', accelerator: 'Ctrl+Z' },
          { label: '重做', role: 'redo', accelerator: 'Ctrl+Y' },
          { type: 'separator' },
          { label: '剪切', role: 'cut', accelerator: 'Ctrl+X' },
          { label: '复制', role: 'copy', accelerator: 'Ctrl+C' },
          { label: '粘贴', role: 'paste', accelerator: 'Ctrl+V' },
          { label: '全选', role: 'selectAll', accelerator: 'Ctrl+A' },
        ],
      },
      {
        label: '视图',
        submenu: [
          { label: '重新加载', role: 'reload', accelerator: 'Ctrl+R' },
          { label: '强制重新加载', role: 'forceReload', accelerator: 'Ctrl+Shift+R' },
          { label: '开发者工具', role: 'toggleDevTools', accelerator: 'F12' },
          { type: 'separator' },
          { label: '实际大小', role: 'resetZoom', accelerator: 'Ctrl+0' },
          { label: '放大', role: 'zoomIn', accelerator: 'Ctrl+Plus' },
          { label: '缩小', role: 'zoomOut', accelerator: 'Ctrl+-' },
          { type: 'separator' },
          { label: '全屏', role: 'togglefullscreen', accelerator: 'F11' },
        ],
      },
      {
        label: '窗口',
        submenu: [
          { label: '最小化', role: 'minimize' },
          { label: '关闭窗口', role: 'close', accelerator: 'Ctrl+W' },
        ],
      },
      {
        label: '帮助',
        submenu: [
          { label: '关于 AI Mate', click: () => mainWindow?.webContents.send('menu:about') },
        ],
      },
    ]
    Menu.setApplicationMenu(Menu.buildFromTemplate(winTemplate))
  }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
  app.on('before-quit', () => { scheduler.stop(); credentials.stop(); permissionDialogs.closeAll(); store.flush() })
}).catch((error) => {
  console.error(error)
  appLogger?.error('[startup] 应用启动失败', error)
  app.exit(1)
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  void mcp?.closeAll()
})
