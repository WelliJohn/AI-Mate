/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { execFile } from 'node:child_process'
import type { BuildTrust } from '../../shared/types'
import type { DesktopPlatform } from '../../shared/platform'

/**
 * 自动更新策略。
 *
 * 1. Windows 绿色版（portable）以单文件解压运行，没有安装目录与卸载信息，
 *    electron-updater 无法用 NSIS 安装包就地升级；如果仍然检查更新，会下载 Setup
 *    后安装失败。这里显式识别 portable 构建并给出「手动下载新版覆盖」的指引，
 *    与 mac 的 dmg/zip 更新路径区分开，避免用户看到无意义的失败提示。
 *
 * 2. macOS 未签名 / ad-hoc 签名的应用无法通过 Squirrel.Mac 的签名校验，
 *    下载可以完成但安装会失败。识别到这类构建时降级为「只检查版本 + 打开发布页」，
 *    避免用户以为更新功能坏了。
 */
export function portableUpdateNotice(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (platform !== 'win32') return null
  if (!env.PORTABLE_EXECUTABLE_DIR && !env.PORTABLE_EXECUTABLE_FILE) return null
  return '当前为 Windows 绿色版，不支持应用内自动更新；请从 GitHub Release 下载新版安装包覆盖当前目录。'
}

export const RELEASE_PAGE_BASE = 'https://github.com/WelliJohn/AI-Mate/releases'

/** 构造发布页地址：指定版本优先，否则跳转 latest。 */
export function releasePageUrl(version?: string): string {
  const safe = version?.trim().match(/^[vV]?(\d[\w.+-]*)$/)
  return safe ? `${RELEASE_PAGE_BASE}/tag/v${safe[1]}` : `${RELEASE_PAGE_BASE}/latest`
}

export type SignatureFlags = Pick<BuildTrust, 'signed' | 'adhoc' | 'manualUpdate'>

/**
 * 解析 macOS `codesign -dv` 输出。
 * Developer ID 之外的任何有效签名（如 Apple Development）也能通过 Squirrel 的
 * 「签名身份一致」校验，所以只把 ad-hoc / 无签名视为必须手动更新。
 */
export function parseMacCodesignOutput(output: string): SignatureFlags {
  const adhoc = /Signature=adhoc/i.test(output)
  const hasAuthority = /Authority=.+/i.test(output)
  const signed = hasAuthority && !adhoc
  return { signed, adhoc, manualUpdate: adhoc || !signed }
}

/** 解析 Windows `Get-AuthenticodeSignature … .Status`。Valid 之外的都视为未签名。 */
export function parseWindowsSignatureStatus(status: string): SignatureFlags {
  const signed = /^\s*Valid\s*$/i.test(status.trim())
  return { signed, adhoc: false, manualUpdate: false }
}

function run(file: string, args: string[]): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 5000 }, (error, stdout, stderr) => {
      resolve({ ok: !error, output: `${stdout || ''}\n${stderr || ''}` })
    })
  })
}

function platformName(platform: NodeJS.Platform): DesktopPlatform {
  if (platform === 'darwin') return 'darwin'
  if (platform === 'win32') return 'win32'
  if (platform === 'linux') return 'linux'
  return platform as DesktopPlatform
}

/**
 * 读取当前可执行文件的签名状态。仅在设置页/更新检查时按需调用，并缓存结果。
 * 检测失败时保守处理：macOS 视为未签名（手动更新），Windows 视为未签名但保留自动更新。
 */
export async function detectBuildTrust(
  platform: NodeJS.Platform = process.platform,
  execPath: string = process.execPath,
): Promise<BuildTrust> {
  const base = { platform: platformName(platform) }
  if (platform === 'darwin') {
    // .app 的可执行文件位于 Contents/MacOS，codesign 需要指向 .app 才能拿到签名身份。
    const target = execPath.includes('.app/Contents/MacOS/')
      ? execPath.slice(0, execPath.indexOf('.app/Contents/MacOS/') + 4)
      : execPath
    const result = await run('/usr/bin/codesign', ['-dv', '--verbose=2', target])
    if (!result.ok && !result.output.trim()) {
      return { ...base, signed: false, adhoc: false, manualUpdate: true }
    }
    return { ...base, ...parseMacCodesignOutput(result.output) }
  }
  if (platform === 'win32') {
    const escaped = execPath.replace(/'/g, "''")
    const command = `(Get-AuthenticodeSignature -LiteralPath '${escaped}').Status`
    const result = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command])
    if (!result.ok) return { ...base, signed: false, adhoc: false, manualUpdate: false }
    return { ...base, ...parseWindowsSignatureStatus(result.output) }
  }
  return { ...base, signed: false, adhoc: false, manualUpdate: false }
}
