/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

/**
 * 渲染层跨平台工具。
 *
 * 平台标识优先取主进程 bootstrap 下发的 `platform`（单元测试可显式注入），
 * 回退到 preload 写入的 `document.documentElement.dataset.platform`，
 * 再回退到 navigator 平台猜测，保证任何调用点都不会因数据未就绪而崩溃。
 */
export type DesktopPlatform = 'aix' | 'android' | 'cygwin' | 'darwin' | 'freebsd' | 'haiku' | 'linux' | 'netbsd' | 'openbsd' | 'sunos' | 'win32' | 'cygwin'

function detectPlatform(): DesktopPlatform {
  if (typeof document !== 'undefined') {
    const tagged = document.documentElement?.dataset?.platform
    if (tagged) return tagged as DesktopPlatform
  }
  if (typeof navigator !== 'undefined') {
    const raw = navigator.platform?.toLowerCase() || ''
    if (raw.includes('mac')) return 'darwin'
    if (raw.includes('win')) return 'win32'
    if (raw.includes('linux')) return 'linux'
  }
  // Node（单元测试 / 主进程）没有 navigator，按当前进程平台回退；
  // 浏览器与 Electron 渲染层始终有 navigator，不会走到这里。
  const nodePlatform = (globalThis as { process?: { platform?: string } }).process?.platform
  if (nodePlatform) return nodePlatform as DesktopPlatform
  return 'darwin'
}

let currentPlatform: DesktopPlatform | null = null

/** 由 App 在 bootstrap 完成后调用，固定后续所有平台判断。 */
export function setDesktopPlatform(platform: DesktopPlatform | undefined): void {
  if (platform) currentPlatform = platform
}

export function getDesktopPlatform(): DesktopPlatform {
  return currentPlatform ?? detectPlatform()
}

export const isWindows = (): boolean => getDesktopPlatform() === 'win32'
export const isMac = (): boolean => getDesktopPlatform() === 'darwin'
export const isLinux = (): boolean => getDesktopPlatform() === 'linux'

/** 修饰键名称：mac 显示 ⌘，Windows/Linux 显示 Ctrl。 */
export function modKeyLabel(): string {
  return isMac() ? '⌘' : 'Ctrl'
}

/** 系统密钥箱名称：mac 为钥匙串，Windows 为凭据管理器（DPAPI），Linux 为系统密钥环。 */
export function keyStoreName(): string {
  if (isWindows()) return 'Windows 凭据管理器（DPAPI）'
  if (isLinux()) return '系统密钥环（libsecret）'
  return 'macOS 钥匙串'
}

/** 系统文件管理器名称：mac 为 Finder，Windows 为资源管理器，Linux 为文件管理器。 */
export function fileManagerName(): string {
  if (isWindows()) return '资源管理器'
  if (isLinux()) return '文件管理器'
  return 'Finder'
}

/** 当前平台是否提供内核级命令沙箱（macOS Seatbelt 为 true，Windows/Linux 为 false）。 */
export function hasCommandSandbox(): boolean {
  return isMac()
}

/** 操作系统展示名。 */
export function osDisplayName(): string {
  if (isWindows()) return 'Windows'
  if (isLinux()) return 'Linux'
  return 'macOS'
}

/** 麦克风系统权限设置路径：录音失败时按平台引导用户打开正确页面。 */
export function microphonePermissionPath(): string {
  if (isWindows()) return '设置 → 隐私和安全性 → 麦克风'
  if (isLinux()) return '系统设置的麦克风权限'
  return '系统设置 → 隐私与安全性 → 麦克风'
}

/** 判断键盘事件是否按下平台主修饰键（mac: Command，其余: Ctrl）。 */
export function hasPrimaryModifier(event: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return isMac() ? event.metaKey : event.ctrlKey
}

/**
 * 渲染层路径工具（不依赖 Node path，避免把主进程能力暴露给渲染层）。
 * 同时接受 `/` 与 `\`，Windows 盘符根目录 `C:\` 与 POSIX 根目录 `/` 都能正确返回。
 */
function separatorOf(value: string): '/' | '\\' {
  const hasBackslash = value.includes('\\')
  const hasSlash = value.includes('/')
  if (hasBackslash && !hasSlash) return '\\'
  return '/'
}

/** 取路径最后一段（根目录返回原值）。 */
export function baseNameOfPath(value: string): string {
  const trimmed = value.replace(/[\\/]+$/, '')
  const segments = trimmed.split(/[\\/]+/).filter(Boolean)
  return segments.at(-1) || value
}

/** 取父目录；已在根目录时返回原路径。 */
export function parentOfPath(value: string): string {
  const trimmed = value.replace(/[\\/]+$/, '')
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (index < 0) return value
  const parent = trimmed.slice(0, index)
  if (!parent) return trimmed.startsWith('/') ? '/' : value
  if (/^[a-zA-Z]:$/.test(parent)) return `${parent}\\`
  return parent
}

/** 拼接路径，分隔符跟随 base：Windows 风格基路径用 `\`，其余用 `/`。 */
export function joinPath(base: string, name: string): string {
  const separator = separatorOf(base)
  return `${base.replace(/[\\/]+$/, '')}${separator}${name.replace(/^[\\/]+/, '')}`
}
