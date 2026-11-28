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

/** 判断键盘事件是否按下平台主修饰键（mac: Command，其余: Ctrl）。 */
export function hasPrimaryModifier(event: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return isMac() ? event.metaKey : event.ctrlKey
}
