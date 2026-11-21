import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, Menu, safeStorage, shell } from 'electron'
import type { RunEvent } from '../shared/types'
import { Store } from './services/store'
import { ModelClient } from './agent/model'
import type { ModelMessage, ModelStreamEvent, ModelTool, ModelUsageHandler } from './agent/model'
import { McpManager } from './services/mcp'
import { AgentOrchestrator } from './agent/orchestrator'
import { registerCoreIpc } from './services/ipc'
import { registerExtensionIpc } from './services/extensions'
import { registerKnowledgeIpc } from './services/knowledge'
import { TaskScheduler } from './services/scheduler'
import { runScheduledTask } from './services/schedule-runner'
import { sendScheduleEmail } from './services/mailer'
import { assertNotificationVerified, sendScheduleWebhook } from './services/notifications'
import { CredentialManager, isCredentialAuthError } from './services/credentials'
import { PermissionDialogManager } from './services/permission-dialog'
import { assertAiMateSession } from './services/ai-mate'
import { WindowsUpdateManager } from './services/windows-updater'
import { OfflineModeManager } from './offline/offline-mode'
import { registerOfflineIpc } from './offline/offline-ipc'

let mainWindow: BrowserWindow | null = null
let mcp: McpManager | undefined
let updater: WindowsUpdateManager | undefined

async function prepareSmokeAccount(): Promise<void> {
  if (!process.argv.includes('--smoke-test')) return
  if (process.env.AIMATE_SMOKE_REGISTRATION === '1') {
    process.env.AIMATE_SMOKE_USERNAME = `winregister${Date.now()}`
    process.env.AIMATE_SMOKE_PASSWORD = 'WinRegister123!'
    return
  }
  if (process.env.AIMATE_SMOKE_USERNAME && process.env.AIMATE_SMOKE_PASSWORD) return
  const server = process.env.AIMATE_SMOKE_SERVER || 'http://localhost:8080'
  const username = `winsmoke${Date.now()}`
  const password = 'WinSmoke123!'
  const response = await fetch(`${server}/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password, nickName: 'Windows UI Smoke' }),
  })
  const payload = await response.json() as { code?: number; msg?: string }
  if (payload.code !== 200) throw new Error(payload.msg || '无法创建 Windows 冒烟测试账号')
  process.env.AIMATE_SMOKE_USERNAME = username
  process.env.AIMATE_SMOKE_PASSWORD = password
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    title: 'AI Mate',
    backgroundColor: '#f7f8fc',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#f7f8fc', symbolColor: '#666576', height: 34 },
    autoHideMenuBar: true,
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
  if (process.argv.includes('--smoke-test')) {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        if (!process.env.AIMATE_SMOKE_USAGE && !process.env.AIMATE_SMOKE_VIEW && !process.env.AIMATE_SMOKE_OUTPUT) {
          setTimeout(() => mainWindow?.webContents.send('permission:request', { id: 'smoke-permission', kind: 'operation', target: 'shell_exec', operation: '## 授权测试\n\n| 项目 | 结果 |\n|---|---|\n| Markdown | 正常 |\n\n```bash\necho authorized\n```', detail: '界面冒烟测试授权请求' }), 500)
        }
        mainWindow?.webContents.executeJavaScript(`(async () => {
          const pause = () => new Promise((resolve) => setTimeout(resolve, 100))
          const smokeAccount = ${JSON.stringify({ username: process.env.AIMATE_SMOKE_USERNAME || '', password: process.env.AIMATE_SMOKE_PASSWORD || '' })}
          const smokeRegistration = ${JSON.stringify(process.env.AIMATE_SMOKE_REGISTRATION === '1')}
          const smokeView = ${JSON.stringify(process.env.AIMATE_SMOKE_VIEW || '')}
          const smokeUsage = ${JSON.stringify(process.env.AIMATE_SMOKE_USAGE === '1')}
          const smokeOutput = ${JSON.stringify(process.env.AIMATE_SMOKE_OUTPUT === '1')}
          const smokeCloud = ${JSON.stringify(process.env.AIMATE_SMOKE_CLOUD === '1')}
          const loginForm = document.querySelector('.login-page form')
          const loginGate = Boolean(loginForm)
          const registrationEntry = Boolean(document.querySelector('.register-login-switch'))
          const noWechatEntry = !document.querySelector('.login-page')?.textContent?.includes('微信扫码登录')
          const serverFieldRemoved = !document.querySelector('.login-page input[autocomplete="url"]') && !document.querySelector('.login-page')?.textContent?.includes('服务端地址')
          const setInput = (selector, value) => {
            const input = document.querySelector(selector)
            if (!input) throw new Error('找不到输入框 ' + selector + '；当前弹窗：' + (document.querySelector('.modal')?.textContent || '无'))
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
            input?.dispatchEvent(new Event('input', { bubbles: true }))
          }
          let confirmationValidation = !smokeRegistration
          if (loginForm && smokeRegistration) {
            document.querySelector('.register-login-switch')?.click()
            await pause()
            setInput('[aria-label="注册账号"]', smokeAccount.username)
            setInput('[aria-label="注册昵称"]', 'Mac 注册冒烟用户')
            setInput('[aria-label="注册密码"]', smokeAccount.password)
            setInput('[aria-label="确认密码"]', 'Different123!')
            await pause()
            loginForm.querySelector('.login-submit')?.click()
            await pause()
            confirmationValidation = Boolean(document.querySelector('.login-error')?.textContent?.includes('两次输入的密码不一致'))
            setInput('[aria-label="确认密码"]', smokeAccount.password)
            await pause()
            loginForm.querySelector('.login-submit')?.click()
          } else if (loginForm) {
            const inputs = loginForm.querySelectorAll('input')
            for (const [input, value] of [[inputs[0], smokeAccount.username], [inputs[1], smokeAccount.password]]) {
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
              input?.dispatchEvent(new Event('input', { bubbles: true }))
            }
            loginForm.querySelector('.login-submit')?.click()
          }
          for (let attempt = 0; attempt < 300 && !document.querySelector('.app-shell'); attempt += 1) await pause()
          if (smokeRegistration) {
            const registeredShell = Boolean(document.querySelector('.app-shell, .model-unavailable'))
            document.querySelector('.provider-status, .account-center-standalone-trigger')?.click()
            await pause()
            const trialCreditsVisible = Boolean(document.querySelector('.account-center-panel')?.textContent?.includes('800'))
            const registrationTabs = [...document.querySelectorAll('.account-center-tabs [role="tab"]')].map((item) => item.textContent?.trim())
            const noTrialMenu = registrationTabs.join(',') === '账户,套餐,订单' && !document.querySelector('.account-center-panel')?.textContent?.includes('申请免费试用')
            return JSON.stringify({ ready: registeredShell, loginGate, registrationEntry, noWechatEntry, serverFieldRemoved, confirmationValidation, trialCreditsVisible, noTrialMenu })
          }
          if (smokeOutput) {
            const outputComposer = document.querySelector('.composer textarea')
            if (outputComposer) {
              Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(outputComposer, '查询杭州天气')
              outputComposer.dispatchEvent(new Event('input', { bubbles: true }))
            }
            await pause()
            document.querySelector('.send-button')?.click()
            let response
            for (let attempt = 0; attempt < 300; attempt += 1) {
              response = document.querySelector('.response-group')
              if (response?.querySelector('.message-actions') && response?.querySelector('.reasoning-block')) break
              await pause()
            }
            response = document.querySelector('.response-group')
            const content = response?.querySelector('.message-content')
            const answerText = content?.textContent || ''
            const reasoningButton = response?.querySelector('.reasoning-block > button')
            const reasoningCollapsed = Boolean(reasoningButton) && !response?.querySelector('.reasoning-content')
            reasoningButton?.click()
            await pause()
            const reasoningText = response?.querySelector('.reasoning-content')?.textContent || ''
            const result = {
              ready: Boolean(document.querySelector('.app-shell')) && Boolean(content),
              singleFinalAnswer: response?.querySelectorAll('.message-content').length === 1 && content?.querySelectorAll('h2').length === 1,
              answerStartsWithTitle: content?.firstElementChild?.tagName === 'H2' && content?.firstElementChild?.textContent?.includes('杭州天气'),
              processRemovedFromAnswer: !answerText.includes('我试着通过 IP') && !answerText.includes('查到了：你当前的网络出口'),
              processInSecondaryReasoning: reasoningCollapsed && reasoningText.includes('我试着通过 IP') && reasoningText.includes('需要先确定用户所在城市'),
              noDuplicatedDraft: !answerText.includes('今天是 11 月 14 日，杭州：小雨转阴'),
              structuredForecast: content?.querySelectorAll('table').length === 2 && answerText.includes('11 月 15 日') && answerText.includes('11 月 16 日'),
              actionableReminder: answerText.includes('今晚出门建议带伞') && answerText.includes('IP 定位仅能精确到城市'),
            }
            reasoningButton?.click()
            await pause()
            response?.scrollIntoView({ block: 'start' })
            await pause()
            return JSON.stringify(result)
          }
          if (smokeUsage) {
            const usageModelButton = document.querySelector('.composer-model-button')
            usageModelButton?.click()
            await pause()
            for (let attempt = 0; attempt < 100 && document.querySelector('.composer-model-menu[aria-busy="true"]'); attempt += 1) await pause()
            const paidModel = [...document.querySelectorAll('.composer-model-option')].find((item) => ['deepseek-v4.1-flash-1017', 'qwen-plus'].includes(item.getAttribute('data-model-name') || ''))
            const paidModelName = paidModel?.getAttribute('data-model-name')
            paidModel?.click()
            for (let attempt = 0; attempt < 100 && paidModelName && usageModelButton?.getAttribute('data-model-name') !== paidModelName; attempt += 1) await pause()
            const usageComposer = document.querySelector('.composer textarea')
            if (usageComposer) {
              Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(usageComposer, '只回复：积分显示联调成功')
              usageComposer.dispatchEvent(new Event('input', { bubbles: true }))
            }
            await pause()
            document.querySelector('.send-button')?.click()
            for (let attempt = 0; attempt < 900 && !document.querySelector('.message-usage'); attempt += 1) await pause()
            const usageElement = document.querySelector('.message-usage')
            const usageText = usageElement?.textContent || ''
            const creditText = document.querySelector('.message-usage-credit')?.textContent || ''
            const actionBar = document.querySelector('.message-actions')
            const regenerateButton = [...document.querySelectorAll('.message-actions button')].find((item) => item.textContent?.includes('重新生成'))
            return JSON.stringify({
              ready: Boolean(document.querySelector('.app-shell')),
              usageVisible: Boolean(usageElement),
              usageSettled: Boolean(creditText.includes('消耗积分:') && !creditText.includes('已记录') && !creditText.includes('未返回')),
              usageNonZero: /[1-9][0-9,]*积分/.test(creditText),
              usagePlacement: usageElement?.parentElement === actionBar && regenerateButton?.nextElementSibling === usageElement,
              usageTextOnly: !actionBar?.textContent?.includes('Tokens') && !actionBar?.textContent?.includes('模型调用'),
              usageText,
            })
          }
          const brandReady = Boolean(document.querySelector('.titlebar')?.textContent?.includes('AI Mate')) && !document.querySelector('.sidebar-brand')?.textContent?.includes('WorkBuddy Max')
          if (smokeView === 'workbench') return JSON.stringify({ ready: brandReady, loginGate, registrationEntry, noWechatEntry, serverFieldRemoved })
          const shell = document.querySelector('.app-shell')
          for (let attempt = 0; attempt < 100 && !document.querySelector('.permission-modal'); attempt += 1) await pause()
          const permissionMarkdown = document.querySelector('.permission-markdown h2')?.textContent === '授权测试' && Boolean(document.querySelector('.permission-markdown table')) && Boolean(document.querySelector('.permission-markdown .language-bash')) && Boolean(document.querySelector('.permission-dialog-footer .permission-reject'))
          document.querySelector('.permission-dialog-footer .permission-reject')?.click()
          await pause()
          const toggle = document.querySelector('.sidebar-brand')
          const before = shell?.classList.contains('sidebar-collapsed')
          toggle?.click()
          await pause()
          const after = shell?.classList.contains('sidebar-collapsed')
          const sidebarToggles = after !== before
          const sidebarDebug = JSON.stringify({ before, after, expanded: toggle?.getAttribute('aria-expanded'), className: shell?.className })
          toggle?.click()
          const permissionModes = document.querySelector('.composer-permission-button span')?.textContent === '询问授权'
          const shortcutHintRemoved = !document.querySelector('.composer-footer .shortcut')
          const modelButton = document.querySelector('.composer-model-button')
          const initialModelName = modelButton?.getAttribute('data-model-name')
          modelButton?.click()
          await pause()
          for (let attempt = 0; attempt < 100 && document.querySelector('.composer-model-menu[aria-busy="true"]'); attempt += 1) await pause()
          const modelMenu = document.querySelector('.composer-model-menu')
          const modelOptions = [...document.querySelectorAll('.composer-model-option')]
          const realModelsOnly = modelOptions.length > 0 && modelOptions.every((item) => !item.getAttribute('data-model-name')?.startsWith('aimate-demo-'))
          const qwenModelVisible = modelOptions.some((item) => item.getAttribute('data-model-name') === 'qwen-plus')
          const modelButtonRect = modelButton?.getBoundingClientRect()
          const modelMenuRect = modelMenu?.getBoundingClientRect()
          const modelMenuAbove = Boolean(modelButtonRect && modelMenuRect && modelMenuRect.bottom <= modelButtonRect.top + 1)
          const nextModel = modelOptions.find((item) => item.getAttribute('data-model-name') === 'qwen-plus' && item.getAttribute('aria-checked') !== 'true') || modelOptions.find((item) => item.getAttribute('aria-checked') !== 'true')
          const nextModelName = nextModel?.getAttribute('data-model-name')
          nextModel?.click()
          for (let attempt = 0; attempt < 100 && nextModelName && modelButton?.getAttribute('data-model-name') !== nextModelName; attempt += 1) await pause()
          const modelSwitched = !nextModelName || modelButton?.getAttribute('data-model-name') === nextModelName
          modelButton?.click()
          await pause()
          for (let attempt = 0; attempt < 100 && document.querySelector('.composer-model-menu[aria-busy="true"]'); attempt += 1) await pause()
          const restoreModel = [...document.querySelectorAll('.composer-model-option')].find((item) => item.getAttribute('data-model-name') === initialModelName)
          restoreModel?.click()
          for (let attempt = 0; attempt < 100 && initialModelName && modelButton?.getAttribute('data-model-name') !== initialModelName; attempt += 1) await pause()
          const modelRestored = !initialModelName || modelButton?.getAttribute('data-model-name') === initialModelName
          const qwenModelVerified = nextModelName !== 'qwen-plus' || modelSwitched
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          const accountTrigger = document.querySelector('.provider-status')
          const accountEntry = accountTrigger?.tagName === 'BUTTON'
          accountTrigger?.click()
          await pause()
          const accountPanel = document.querySelector('.account-center-panel')
          const accountTriggerRect = accountTrigger?.getBoundingClientRect()
          const accountPanelRect = accountPanel?.getBoundingClientRect()
          const accountOpensAbove = Boolean(accountPanelRect && accountTriggerRect && accountPanelRect.bottom <= accountTriggerRect.top + 1)
          const accountTabs = [...document.querySelectorAll('.account-center-tabs [role="tab"]')].map((item) => item.textContent?.trim())
          const noTrialMenu = accountTabs.join(',') === '账户,套餐,订单' && !accountPanel?.textContent?.includes('申请免费试用') && !accountTrigger?.textContent?.includes('试用')
          const accountLogoutEntry = Boolean(accountPanel?.querySelector('.account-logout-button'))
          if (smokeView === 'account') {
            await pause()
            await pause()
            return JSON.stringify({ ready: brandReady, accountEntry, accountOpensAbove, noTrialMenu })
          }
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          await pause()
          document.querySelector('.settings-link')?.click()
          await pause()
          const dialog = Boolean(document.querySelector('.configuration-modal'))
          const thirdPartyTab = [...document.querySelectorAll('.settings-nav button')].find((item) => item.textContent?.includes('应用连接'))
          thirdPartyTab?.click()
          await pause()
          const thirdParty = Boolean(document.querySelector('.connections-manager'))
          const modelSettingsRemoved = ![...document.querySelectorAll('.settings-nav button')].some((item) => item.textContent?.includes('模型服务')) && !document.querySelector('.ai-mate-cloud-panel')
          const aboutTab = [...document.querySelectorAll('.settings-nav button')].find((item) => item.textContent?.includes('关于产品'))
          aboutTab?.click()
          await pause()
          const productFeatures = document.querySelector('.product-features h3')?.textContent === '产品功能介绍' && document.querySelectorAll('.feature-card').length === 4
          document.querySelector('.configuration-modal .modal-header .icon-button')?.click()
          document.querySelector('.nav-button[aria-label="定时任务"]')?.click()
          await pause()
          document.querySelector('.page-header .primary-button')?.click()
          await pause()
          const notificationChannels = document.querySelectorAll('.schedule-notification-options button').length === 3
          const notificationContent = Boolean(document.querySelector('.modal[role="dialog"]')?.textContent?.includes('大模型最终整理的正文'))
          document.querySelector('.schedule-notification-options button.unverified')?.click()
          await pause()
          const notificationJump = document.querySelectorAll('.configuration-modal .notification-channel-settings').length === 2 && Boolean(document.querySelector('.configuration-modal')?.textContent?.includes('钉钉机器人'))
          document.querySelector('.configuration-modal .modal-header .icon-button')?.click()
          document.querySelector('.nav-button[aria-label="技能中心"]')?.click()
          await pause()
          const hubTab = [...document.querySelectorAll('.skill-tab')].find((item) => item.textContent?.includes('SkillHub'))
          hubTab?.click()
          await pause()
          const skillUpdates = Boolean(document.querySelector('.skill-update-bar'))
          document.querySelector('.nav-button[aria-label="云文档"]')?.click()
          await pause()
          const cloudDocsPanel = Boolean(document.querySelector('.clouddoc-panel'))
          const cloudDocsFolders = Boolean(document.querySelector('.clouddoc-folders'))
          const cloudDocsTable = Boolean(document.querySelector('.clouddoc-table'))
          const cloudDocsNoUpdateBar = !document.querySelector('.skill-update-bar')
          if (smokeCloud) {
            const waitFor = async (predicate, attempts = 300) => {
              for (let attempt = 0; attempt < attempts; attempt += 1) { if (predicate()) return true; await pause() }
              return false
            }
            const clickFolder = (name) => {
              const row = [...document.querySelectorAll('.clouddoc-folder-row')].find((item) => item.querySelector('.clouddoc-folder-name')?.textContent === name)
              row?.querySelector('.clouddoc-folder-item')?.click()
            }
            const emptyFolderReady = await waitFor(() => {
              const button = document.querySelector('.clouddoc-personal-tree .clouddoc-first-folder button')
              return button && !button.disabled
            })
            if (!emptyFolderReady) throw new Error('个人空目录或新建入口未就绪：' + (document.querySelector('.clouddoc-folders')?.textContent || '无目录面板'))
            const cloudEmptyPersonal = document.querySelectorAll('.clouddoc-personal-tree .clouddoc-folder-row').length === 0
            const cloudSharedSeparate = Boolean(document.querySelector('.clouddoc-shared-tree')) && ![...document.querySelectorAll('.clouddoc-personal-tree .clouddoc-folder-name')].some((item) => item.textContent === '知识库')
            document.querySelector('.clouddoc-personal-tree .clouddoc-first-folder button')?.click()
            const folderModalReady = await waitFor(() => document.querySelector('.clouddoc-modal .clouddoc-field input'))
            if (!folderModalReady) throw new Error('点击新建第一个目录后弹窗未出现')
            setInput('.clouddoc-modal .clouddoc-field input', '项目资料')
            document.querySelector('.clouddoc-modal .modal-actions .primary-button')?.click()
            const cloudCreated = await waitFor(() => document.querySelector('.clouddoc-folder-row.active .clouddoc-folder-name')?.textContent === '项目资料')
            document.querySelector('.clouddoc-actions .primary-button')?.click()
            const cloudUploaded = await waitFor(() => document.querySelector('.clouddoc-table tbody')?.textContent?.includes('aimate-cloud-ui-smoke.md'))
            document.querySelector('.clouddoc-table tbody tr .clouddoc-row-actions button')?.click()
            const cloudPreviewed = await waitFor(() => document.querySelector('.clouddoc-preview-text')?.textContent?.includes('界面全链路标记'))
            document.querySelector('.clouddoc-modal .modal-actions .primary-button')?.click()
            await pause()
            document.querySelector('.clouddoc-folder-row.active .clouddoc-folder-actions button[aria-label="重命名目录"]')?.click()
            await pause()
            setInput('.clouddoc-modal .clouddoc-field input', '项目资料已改名')
            document.querySelector('.clouddoc-modal .modal-actions .primary-button')?.click()
            const cloudRenamed = await waitFor(() => document.querySelector('.clouddoc-folder-row.active .clouddoc-folder-name')?.textContent === '项目资料已改名')
            ;[...document.querySelectorAll('.clouddoc-actions button')].find((item) => item.textContent?.includes('新建目录'))?.click()
            await pause()
            setInput('.clouddoc-modal .clouddoc-field input', '移动目标')
            document.querySelector('.clouddoc-modal .modal-actions .primary-button')?.click()
            await waitFor(() => document.querySelector('.clouddoc-folder-row.active .clouddoc-folder-name')?.textContent === '移动目标')
            clickFolder('项目资料已改名')
            await pause()
            ;[...document.querySelectorAll('.clouddoc-table tbody tr .clouddoc-row-actions button')].find((item) => item.textContent?.includes('移动'))?.click()
            await pause()
            const moveSelect = document.querySelector('.clouddoc-modal select')
            const targetOption = [...(moveSelect?.options || [])].find((item) => item.textContent?.includes('移动目标'))
            if (moveSelect && targetOption) {
              Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(moveSelect, targetOption.value)
              moveSelect.dispatchEvent(new Event('change', { bubbles: true }))
            }
            await pause()
            document.querySelector('.clouddoc-modal .modal-actions .primary-button')?.click()
            await pause()
            clickFolder('移动目标')
            const cloudMoved = await waitFor(() => document.querySelector('.clouddoc-personal-tree .clouddoc-folder-row.active .clouddoc-folder-name')?.textContent === '移动目标' && document.querySelector('.clouddoc-table tbody')?.textContent?.includes('aimate-cloud-ui-smoke.md'))
            const cloudRootHidden = ![...document.querySelectorAll('.clouddoc-folder-name')].some((item) => item.textContent === '我的文档')
            return JSON.stringify({ ready: brandReady, cloudEmptyPersonal, cloudSharedSeparate, cloudCreated, cloudUploaded, cloudPreviewed, cloudRenamed, cloudMoved, cloudRootHidden })
          }
          document.querySelector('.nav-button[aria-label="智能办公"]')?.click()
          await pause()
          const composer = document.querySelector('.composer textarea')
          if (composer) {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(composer, '/')
            composer.dispatchEvent(new Event('input', { bubbles: true }))
          }
          await pause()
          const slashMenuElement = document.querySelector('.slash-menu')
          const slashMenu = Boolean(slashMenuElement)
          const slashOptions = document.querySelectorAll('.slash-option').length
          const slashRect = slashMenuElement?.getBoundingClientRect()
          const slashHit = slashRect ? document.elementFromPoint(slashRect.left + slashRect.width / 2, slashRect.top + Math.min(20, slashRect.height / 2)) : null
          const slashVisible = Boolean(slashRect && slashRect.width > 0 && slashRect.height > 0 && slashMenuElement?.contains(slashHit))
          const slashScrollable = Boolean(slashMenuElement && slashMenuElement.scrollHeight > slashMenuElement.clientHeight && getComputedStyle(slashMenuElement).overflowY === 'auto')
          const slashDebug = JSON.stringify({ rect: slashRect ? { top: slashRect.top, left: slashRect.left, width: slashRect.width, height: slashRect.height } : null, hit: slashHit ? slashHit.tagName + '.' + slashHit.getAttribute('class') : '', hitParent: slashHit?.parentElement?.className || '', layers: ['.composer', '.composer-wrap', '.chat-panel', '.messages'].map((selector) => { const element = document.querySelector(selector); const style = element ? getComputedStyle(element) : null; return { selector, zIndex: style?.zIndex, position: style?.position, transform: style?.transform, overflow: style?.overflow } }), menuStyle: slashMenuElement ? getComputedStyle(slashMenuElement).cssText : '' })
          document.querySelector('.slash-option')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
          await pause()
          const skillChosen = Boolean(composer && composer.value.startsWith('/') && composer.value.includes(' ') && !document.querySelector('.active-skill-chip') && !document.querySelector('.slash-menu'))
          const sidebarGroups = [...document.querySelectorAll('.nav-section-label')].map((item) => item.textContent).join(',') === '工作空间,能力与资源'
          const sidebarSystemActions = document.querySelectorAll('.sidebar-system-actions > .settings-link').length === 2 && !document.querySelector('.logout-link')
          const sidebarRect = document.querySelector('.app-sidebar')?.getBoundingClientRect()
          const sidebarWithinViewport = Boolean(sidebarRect && sidebarRect.bottom <= window.innerHeight + 1)
          const updateEntry = document.querySelector('.update-entry')
          updateEntry?.click()
          for (let attempt = 0; attempt < 100 && !document.querySelector('.update-modal'); attempt += 1) await pause()
          const updateUnavailableFlow = Boolean(document.querySelector('.update-modal')?.textContent?.includes('开发环境'))
          document.querySelector('.update-modal .update-status-panel button')?.click()
          await pause()
          const updateModalClosed = !document.querySelector('.update-modal')
          return JSON.stringify({ ready: brandReady, sidebarGroups, sidebarSystemActions, sidebarWithinViewport, accountLogoutEntry, updateUnavailableFlow, updateModalClosed, loginGate: loginGate || Boolean(shell), registrationEntry, noWechatEntry, serverFieldRemoved, sidebarToggles, permissionModes, shortcutHintRemoved, modelOptionsVisible: modelOptions.length > 0, realModelsOnly, qwenModelVisible, modelMenuAbove, modelSwitched, modelRestored, qwenModelVerified, permissionMarkdown, dialog, thirdParty, modelSettingsRemoved, accountEntry, accountOpensAbove, noTrialMenu, productFeatures, notificationChannels, notificationContent, notificationJump, skillUpdates, cloudDocsPanel, cloudDocsFolders, cloudDocsTable, cloudDocsNoUpdateBar, attachmentHint: document.querySelector('.composer-hint')?.textContent?.includes('支持文档、表格与图片'), slashMenu, slashOptions, slashVisible, slashScrollable, skillChosen, sidebarDebug, slashDebug })
        })()`, true).then(async (result) => {
          const checks = JSON.parse(String(result)) as Record<string, boolean>
          if (Object.values(checks).every((value) => typeof value === 'string' || value)) {
            const screenshot = process.env.AIMATE_SMOKE_SCREENSHOT
            if (screenshot && mainWindow) {
              const image = await mainWindow.webContents.capturePage()
              await fs.promises.mkdir(path.dirname(screenshot), { recursive: true })
              await fs.promises.writeFile(screenshot, image.toPNG())
            }
            console.log('SMOKE_TEST_OK')
            app.exit(0)
          } else {
            console.error(`SMOKE_TEST_FAILED: ${JSON.stringify(checks)}`)
            app.exit(1)
          }
        }).catch(async (error) => {
          console.error(`SMOKE_TEST_FAILED: ${error instanceof Error ? (error.stack || error.message) : String(error)}`)
          const screenshot = process.env.AIMATE_SMOKE_SCREENSHOT
          if (screenshot && mainWindow) {
            try {
              const image = await mainWindow.webContents.capturePage()
              await fs.promises.mkdir(path.dirname(screenshot), { recursive: true })
              await fs.promises.writeFile(screenshot, image.toPNG())
            } catch { /* retain the original smoke error */ }
          }
          app.exit(1)
        })
      }, 1500)
    })
  }
}

const customUserDataDirectory = process.argv.some((argument) => argument.startsWith('--user-data-dir'))
if (!customUserDataDirectory && process.argv.includes('--smoke-test')) {
  app.setPath('userData', path.join(app.getPath('temp'), `ai-mate-windows-smoke-${process.pid}`))
} else if (!customUserDataDirectory) {
  // Keep the original data location across the AI Mate rebrand so login state and local work survive upgrades.
  app.setPath('userData', path.join(app.getPath('appData'), 'WorkBuddy Max'))
}

app.whenReady().then(async () => {
  await prepareSmokeAccount()
  const store = new Store(app.getPath('userData'))
  const credentials = new CredentialManager(store, (states) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('credential:event', states)
  })
  const cloudProbe = async (): Promise<boolean> => {
    try {
      const serverUrl = store.getSettings().cloud.serverUrl
      if (!serverUrl) return false
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 4000)
      try {
        const response = await fetch(`${serverUrl.replace(/\/+$/, '')}/health`, { signal: controller.signal })
        return response.ok
      } finally {
        clearTimeout(timer)
      }
    } catch {
      return false
    }
  }
  const offlineMode = new OfflineModeManager(app.getPath('userData'), (entry) => store.audit(entry), cloudProbe)
  offlineMode.start()
  offlineMode.onHealthChange((health) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('offline:health', health)
  })
  mcp = new McpManager({
    onSuccess: (server) => credentials.markValid({ kind: 'mcp', resourceId: server.id, name: server.name }),
    onError: (server, error) => { if (isCredentialAuthError(error)) credentials.markAuthError({ kind: 'mcp', resourceId: server.id, name: server.name }, error) },
  })
  const emit = (event: RunEvent) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('agent:event', event)
  }
  let outputSmokeRound = 0
  const modelFactory = (onUsage?: ModelUsageHandler) => {
    const settings = store.getSettings()
    // 离线模式 / auto 降级：绕过云端会话守卫，切换到本地 Ollama provider（免 Key）。
    const offlineProvider = offlineMode.resolveProvider(settings.provider)
    if (offlineProvider) {
      return new ModelClient(offlineProvider, undefined, {
        onSuccess: () => credentials.markValid({ kind: 'model', name: offlineProvider.name }),
        onUsage,
      })
    }
    assertAiMateSession(settings)
    if (process.argv.includes('--smoke-test') && process.env.AIMATE_SMOKE_OUTPUT === '1') {
      return {
        complete: async (_messages: ModelMessage[], _tools: ModelTool[], _signal: AbortSignal | undefined, _json: boolean, _timeoutMs: number, onStream?: (event: ModelStreamEvent) => void) => {
          outputSmokeRound += 1
          onStream?.({ type: 'start' })
          if (outputSmokeRound === 1) {
            const content = '我试着通过 IP 查一下位置。\n\n查到了：你当前的网络出口 IP 位于杭州（浙江），我按杭州查了天气。\n\n今天是 11 月 14 日，杭州：小雨转阴，夜间有雾。'
            onStream?.({ type: 'reasoning', delta: '需要先确定用户所在城市，再查询实时天气。' })
            onStream?.({ type: 'content', delta: content })
            onStream?.({ type: 'round_end', hasToolCalls: true })
            await new Promise((resolve) => setTimeout(resolve, 60))
            return { content, toolCalls: [{ id: 'smoke-weather-search', name: 'search_files', arguments: { query: '杭州天气' } }] }
          }
          const content = [
            '## 杭州天气｜11 月 14 日',
            '',
            '**现在阴天，偶有零星小雨，气温约 17℃。今晚雨势减弱，明后天逐渐转好。**',
            '',
            '### 当前情况',
            '',
            '| 项目 | 情况 |',
            '| --- | --- |',
            '| 体感 / 湿度 | 17.6℃ / 95% |',
            '| 今日气温 | 16～22℃ |',
            '| 风与能见度 | 北风约 9 km/h，夜间有雾 |',
            '',
            '### 明后天',
            '',
            '| 日期 | 天气 | 气温 | 降水概率 |',
            '| --- | --- | --- | --- |',
            '| 11 月 15 日 | 多云转晴，上午有轻雾 | 15～19℃ | 约 20% |',
            '| 11 月 16 日 | 多云到晴 | 12～19℃ | 基本无雨 |',
            '',
            '> 今晚出门建议带伞；路面湿滑、能见度偏低，夜间驾驶注意车灯和车距。早晚转凉，可备一件外套。',
            '',
            '注：IP 定位仅能精确到城市，所在区县的实际天气可能略有差异。',
          ].join('\n')
          onStream?.({ type: 'reasoning', delta: '已核对当前天气与后续预报，合并重复数据并整理为最终回答。' })
          onStream?.({ type: 'content', delta: content })
          onStream?.({ type: 'round_end', hasToolCalls: false })
          await new Promise((resolve) => setTimeout(resolve, 60))
          return { content, toolCalls: [] }
        },
      } as unknown as ModelClient
    }
    let apiKey: string | undefined
    if (settings.provider.apiKeyEncrypted) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('系统安全存储不可用，无法读取模型凭证')
      apiKey = safeStorage.decryptString(Buffer.from(settings.provider.apiKeyEncrypted, 'base64'))
    }
    return new ModelClient(settings.provider, apiKey, {
      onAuthFailure: (message) => credentials.markAuthError({ kind: 'model', name: settings.provider.name }, message),
      onSuccess: () => credentials.markValid({ kind: 'model', name: settings.provider.name }),
      onUsage,
    })
  }
  const permissionDialogs = new PermissionDialogManager(() => mainWindow)
  const orchestrator = new AgentOrchestrator(store, mcp, modelFactory, emit, (request) => permissionDialogs.prompt(request))
  const scheduler = new TaskScheduler({
    store,
    runTask: (task) => runScheduledTask(store, orchestrator, task),
    sendResult: async (task, result) => {
      const settings = store.getSettings()
      const channel = task.notificationChannel || 'email'
      assertNotificationVerified(settings, channel)
      const resultText = result.text.trim()
      if (!resultText && !result.attachments.length) throw new Error('大模型未生成可推送的文本或文档结果')
      if (channel === 'email') {
        const email = settings.email
        let password = ''
        if (email.passwordEncrypted) {
          if (!safeStorage.isEncryptionAvailable()) throw new Error('系统安全存储不可用，无法读取邮箱授权码')
          password = safeStorage.decryptString(Buffer.from(email.passwordEncrypted, 'base64'))
        }
        try {
          await sendScheduleEmail(email, password, {
            subject: `【AI Mate 定时任务】${task.name}`,
            text: resultText || '大模型已整理并生成本次结果文档，请查收附件。',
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
      if (!safeStorage.isEncryptionAvailable()) throw new Error('系统安全存储不可用，无法读取机器人配置')
      const webhook = safeStorage.decryptString(Buffer.from(config.webhookEncrypted!, 'base64'))
      const secret = config.secretEncrypted ? safeStorage.decryptString(Buffer.from(config.secretEncrypted, 'base64')) : ''
      await sendScheduleWebhook(channel, config, webhook, secret, {
        subject: `【AI Mate 定时任务】${task.name}`,
        text: `${resultText}${result.attachments.length ? `\n结果文件：${result.attachments.map((file) => file.name).join('、')}` : ''}`,
      })
    },
  })
  scheduler.start()
  updater = new WindowsUpdateManager(() => mainWindow)
  const context = { store, mcp, orchestrator, modelFactory, scheduler, credentials, permissionDialogs, getWindow: () => mainWindow, updater, offlineMode }
  registerCoreIpc(context)
  registerExtensionIpc(context)
  registerKnowledgeIpc(context)
  registerOfflineIpc(context)
  credentials.start()
  // 已登录则启动后立即检查一次，并按固定间隔轮询；登录成功后渲染层也会主动触发一次检查。
  updater.start(() => store.getSettings())
  createWindow()
  const template: Electron.MenuItemConstructorOptions[] = [
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
  app.on('before-quit', () => { scheduler.stop(); credentials.stop(); permissionDialogs.closeAll(); updater?.stop(); offlineMode.stop(); store.flush() })
}).catch((error) => {
  console.error(error)
  app.exit(1)
})

app.on('window-all-closed', () => {
  app.quit()
})

app.on('before-quit', () => {
  void mcp?.closeAll()
})
