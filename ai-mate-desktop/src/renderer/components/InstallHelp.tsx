/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useEffect, useState } from 'react'
import { Check, Copy, ExternalLink, KeyRound, LoaderCircle, RefreshCw, ShieldAlert, ShieldCheck, TerminalSquare } from 'lucide-react'
import type { BuildTrust } from '@shared/types'
import { isMac, isWindows, keyStoreName, osDisplayName } from '@shared/platform'

const APP_PATH = '/Applications/AI Mate.app'
const UNQUARANTINE_COMMAND = `xattr -dr com.apple.quarantine "${APP_PATH}"`

/**
 * 安装与帮助页。
 * 未签名预览版的主要摩擦发生在「首次打开」和「每次更新后」：
 * 这里把 Gatekeeper / SmartScreen 的处理步骤、更新方式和凭证失效说明放到应用内，
 * 避免用户只能去 GitHub README 里翻。
 */
export default function InstallHelp({ version }: { version: string }) {
  const [trust, setTrust] = useState<BuildTrust | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let mounted = true
    window.desktop.getBuildTrust()
      .then((info) => { if (mounted) setTrust(info) })
      .catch(() => undefined)
    return () => { mounted = false }
  }, [])

  const pending = !trust
  const manualUpdate = trust?.manualUpdate ?? false
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return <div className="install-help">
    <div className="settings-section-header">
      <div><h2>安装与帮助</h2><p>{osDisplayName()} 安装、更新与凭证恢复说明。</p></div>
      <span className={`local-badge ${manualUpdate ? 'help-warning' : ''}`}>{pending ? <LoaderCircle size={13} className="spin" /> : manualUpdate ? <ShieldAlert size={13} /> : <ShieldCheck size={13} />}{pending ? '检测中' : manualUpdate ? '未签名预览版' : '签名正常'}</span>
    </div>

    <div className={`install-trust-card ${pending ? '' : manualUpdate ? 'is-manual' : 'is-signed'}`}>
      {pending ? <LoaderCircle size={20} className="spin" /> : manualUpdate ? <ShieldAlert size={20} /> : <ShieldCheck size={20} />}
      <div>
        <strong>{pending ? '正在检测当前构建的签名状态…' : manualUpdate ? '当前为未签名预览版' : '当前构建已通过代码签名校验'}</strong>
        <p>{pending
          ? '检测完成后会给出对应的安装与更新说明。'
          : manualUpdate
            ? '未使用正式代码签名，系统会提示来源不明；应用内不会执行自动安装，更新时请从发布页下载新版安装包覆盖安装。'
            : '可以在应用内下载并安装更新，系统不会弹出「来源不明」提示。'}</p>
        <div className="install-trust-meta">
          <span>版本 {version}</span>
          <span>{osDisplayName()}</span>
          <span>{trust ? (trust.signed ? '已签名' : trust.adhoc ? 'ad-hoc 签名' : '未签名') : '检测中…'}</span>
        </div>
      </div>
    </div>

    {isMac() && <section className="install-step-group">
      <h3><TerminalSquare size={17} />macOS 首次打开</h3>
      <ol className="install-steps">
        <li>从发布页下载 <code>AI-Mate-{version}-arm64.dmg</code>（Apple Silicon）或 <code>x64.dmg</code>（Intel），双击打开。</li>
        <li>把 <strong>AI Mate</strong> 拖入「应用程序」文件夹，不要直接在 DMG 内运行。</li>
        <li>首次打开若提示「无法验证开发者」或「已损坏」，打开 <strong>系统设置 → 隐私与安全性</strong>，在页面底部选择「仍要打开」。</li>
        <li>如果系统没有显示「仍要打开」，在「终端」执行下面的命令解除隔离属性，然后重新打开应用。</li>
      </ol>
      <div className="install-command"><code>{UNQUARANTINE_COMMAND}</code><button className="secondary-button small" onClick={() => void copy(UNQUARANTINE_COMMAND)}>{copied ? <Check size={13} /> : <Copy size={13} />}{copied ? '已复制' : '复制命令'}</button></div>
      <p className="install-hint">命令只移除下载隔离标记，不会修改应用内容。企业设备若由 MDM 管控，可能需要管理员权限。</p>
    </section>}

    {isWindows() && <section className="install-step-group">
      <h3><TerminalSquare size={17} />Windows 首次安装</h3>
      <ol className="install-steps">
        <li>从发布页下载 <code>AI-Mate-Setup-{version}-x64.exe</code>（或 arm64）。</li>
        <li>若出现「Windows 已保护你的电脑」，点击 <strong>更多信息 → 仍要运行</strong>。</li>
        <li>安装完成后从开始菜单启动；绿色版解压后直接运行，但需要手动下载新版覆盖。</li>
        <li>未签名版本的 SmartScreen 提示会在每个新版本首次运行时再次出现，这是系统行为，不代表文件损坏。</li>
      </ol>
      <p className="install-hint">下载后可比对发布页提供的 SHA-256 校验值，确认安装包完整且未被篡改。</p>
    </section>}

    <section className="install-step-group">
      <h3><RefreshCw size={17} />更新方式</h3>
      <p>{pending ? '检测完成后会显示当前构建支持的更新方式。' : manualUpdate
        ? '点击「关于产品 → 软件更新」检查版本；发现新版本后打开发布页下载安装包覆盖安装。覆盖安装不会删除本地会话、工作区文件与配置。'
        : '点击「关于产品 → 软件更新」即可在应用内下载并重启安装。'}</p>
      <div className="install-actions">
        <button className="primary-button" onClick={() => void window.desktop.openReleasePage()}><ExternalLink size={15} />打开发布页</button>
      </div>
    </section>

    <section className="install-step-group">
      <h3><KeyRound size={17} />API Key 与凭证失效</h3>
      <p>凭证使用 {keyStoreName()} 加密保存，并与当前系统用户和签名身份绑定。未签名预览版每次重新打包后签名标识可能变化，旧的模型 API Key、MCP 凭证、邮箱授权码会提示「已失效」或「无法解密」。</p>
      <ol className="install-steps">
        <li>打开「偏好设置 → 模型服务」，重新填写提示失效的 API Key。</li>
        <li>打开「偏好设置 → 应用连接」，重新填写对应 MCP 服务的凭证。</li>
        <li>邮箱授权码在「偏好设置 → 基础设置」中重新填写并测试。</li>
      </ol>
      <p className="install-hint">重新填写后立即恢复，不会影响会话记录和已生成的文件。</p>
    </section>

    <section className="install-step-group">
      <h3><ShieldCheck size={17} />仍然无法解决？</h3>
      <p>在 GitHub Issues 中反馈时，请附上系统版本、AI Mate 版本和问题现象，不要粘贴 API Key 或完整密钥。</p>
      <div className="install-actions">
        <a className="secondary-button" href="https://github.com/WelliJohn/AI-Mate/issues" target="_blank" rel="noreferrer"><ExternalLink size={15} />反馈问题</a>
        <a className="secondary-button" href="https://github.com/WelliJohn/AI-Mate#readme" target="_blank" rel="noreferrer"><ExternalLink size={15} />查看使用文档</a>
      </div>
    </section>
  </div>
}
