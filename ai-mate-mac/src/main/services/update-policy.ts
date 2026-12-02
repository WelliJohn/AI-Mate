/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

/**
 * 自动更新策略。
 *
 * Windows 绿色版（portable）以单文件解压运行，没有安装目录与卸载信息，
 * electron-updater 无法用 NSIS 安装包就地升级；如果仍然检查更新，会下载 Setup
 * 后安装失败。这里显式识别 portable 构建并给出「手动下载新版覆盖」的指引，
 * 与 mac 的 dmg/zip 更新路径区分开，避免用户看到无意义的失败提示。
 */
export function portableUpdateNotice(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (platform !== 'win32') return null
  if (!env.PORTABLE_EXECUTABLE_DIR && !env.PORTABLE_EXECUTABLE_FILE) return null
  return '当前为 Windows 绿色版，不支持应用内自动更新；请从 GitHub Release 下载新版安装包覆盖当前目录。'
}
