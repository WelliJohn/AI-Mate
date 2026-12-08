/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import path from 'node:path'

/**
 * 命令沙箱的环境变量构造。
 *
 * mac/Linux 只注入白名单变量即可；Windows 不同：CreateProcess 与 PowerShell、git、python
 * 都依赖 SystemRoot / ComSpec / PATHEXT 等系统变量，缺少时会出现「命令启动失败」或
 * `npm`（.cmd 启动器）无法解析。这里只补充与系统运行相关、且不含用户凭据的键，
 * 同时把 HOME/USERPROFILE/APPDATA/LOCALAPPDATA 指向任务临时目录，
 * 与 mac 侧 HOME=临时目录 的隔离语义保持一致，避免读取用户级配置与缓存。
 */
const WINDOWS_SYSTEM_ENV_KEYS = [
  'SystemRoot',
  'windir',
  'SystemDrive',
  'ComSpec',
  'PATHEXT',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'ProgramW6432',
  'CommonProgramFiles',
  'CommonProgramFiles(x86)',
  'ProgramData',
  'ALLUSERSPROFILE',
  'PUBLIC',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'PROCESSOR_IDENTIFIER',
  'PROCESSOR_LEVEL',
  'PROCESSOR_REVISION',
  'OS',
  'USERNAME',
  'USERDOMAIN',
  'COMPUTERNAME',
] as const

const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC'

export interface SandboxEnvOptions {
  /** 目标平台，默认当前平台；显式传入便于单元测试。 */
  platform?: NodeJS.Platform
  /** 宿主环境，默认 process.env。 */
  baseEnv?: NodeJS.ProcessEnv
  /** 任务临时目录，用作隔离后的用户主目录。 */
  temporary: string
  /** 业务显式注入的变量（PATH、TEMP、npm 配置等），优先级最高。 */
  overrides: NodeJS.ProcessEnv
}

/** 构造命令子进程环境：Windows 补齐系统变量并隔离用户目录，其余平台只保留显式变量。 */
export function buildSandboxEnv(options: SandboxEnvOptions): NodeJS.ProcessEnv {
  const platform = options.platform ?? process.platform
  const baseEnv = options.baseEnv ?? process.env
  const env: NodeJS.ProcessEnv = {}

  if (platform === 'win32') {
    for (const key of WINDOWS_SYSTEM_ENV_KEYS) {
      const value = baseEnv[key]
      if (value) env[key] = value
    }
    if (!env.PATHEXT) env.PATHEXT = DEFAULT_PATHEXT
    // 显式使用 win32 语义：单元测试在 mac/Linux 上跑时，path.parse/join 会按 POSIX
    // 处理 `C:\...`，导致 HOMEDRIVE/HOMEPATH 与子目录拼接错误。
    const win = path.win32
    const root = win.parse(options.temporary).root
    env.USERPROFILE = options.temporary
    env.HOMEDRIVE = root.replace(/[\\/]+$/, '') || env.HOMEDRIVE
    env.HOMEPATH = options.temporary.slice(Math.max(root.length - 1, 0)) || env.HOMEPATH
    env.APPDATA = win.join(options.temporary, 'appdata')
    env.LOCALAPPDATA = win.join(options.temporary, 'localappdata')
  }

  return { ...env, ...options.overrides }
}
