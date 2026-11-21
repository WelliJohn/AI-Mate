/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { PlatformAdapter } from './types'
import { MacAdapter } from './mac-adapter'
import { WindowsAdapter } from './windows-adapter'
import { LinuxAdapter } from './linux-adapter'

let cached: PlatformAdapter | null = null

/** 按当前操作系统返回平台适配器，单例缓存，避免重复初始化原生句柄。 */
export function getPlatformAdapter(): PlatformAdapter {
  if (cached) return cached
  switch (process.platform) {
    case 'darwin':
      cached = new MacAdapter()
      break
    case 'win32':
      cached = new WindowsAdapter()
      break
    default:
      cached = new LinuxAdapter()
      break
  }
  return cached
}

export type { PlatformAdapter, SandboxExecOptions, SandboxExecResult, OcrOptions } from './types'
