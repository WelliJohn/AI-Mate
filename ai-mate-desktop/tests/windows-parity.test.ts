/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { describe, expect, it } from 'vitest'
import { withPowerShellBom } from '../src/main/platform/powershell'
import { buildSandboxEnv } from '../src/main/tools/sandbox-env'
import { portableUpdateNotice } from '../src/main/services/update-policy'
import { buildPythonInvocation, isHighRiskShellCommand } from '../src/main/tools/local'

describe('PowerShell 脚本编码', () => {
  it('补 UTF-8 BOM，保证 Windows PowerShell 5.1 正确解析中文', () => {
    const script = 'Write-Output "中文路径"'
    expect(withPowerShellBom(script)).toBe(`\uFEFF${script}`)
  })

  it('已有 BOM 时不重复添加', () => {
    const script = '\uFEFFWrite-Output 1'
    expect(withPowerShellBom(script)).toBe(script)
  })
})

describe('命令沙箱环境变量', () => {
  it('Windows 补齐系统变量并把用户目录隔离到临时目录', () => {
    const env = buildSandboxEnv({
      platform: 'win32',
      baseEnv: {
        SystemRoot: 'C:\\Windows',
        ComSpec: 'C:\\Windows\\system32\\cmd.exe',
        PATHEXT: '.EXE;.CMD',
        USERPROFILE: 'C:\\Users\\real',
        APPDATA: 'C:\\Users\\real\\AppData\\Roaming',
        LOCALAPPDATA: 'C:\\Users\\real\\AppData\\Local',
        SECRET_TOKEN: 'must-not-leak',
      },
      temporary: 'C:\\Temp\\ai-mate\\task-1',
      overrides: { PATH: 'C:\\Tools' },
    })
    expect(env.SystemRoot).toBe('C:\\Windows')
    expect(env.ComSpec).toContain('cmd.exe')
    expect(env.PATHEXT).toBe('.EXE;.CMD')
    expect(env.USERPROFILE).toBe('C:\\Temp\\ai-mate\\task-1')
    expect(env.HOMEDRIVE).toBe('C:')
    expect(env.HOMEPATH).toBe('\\Temp\\ai-mate\\task-1')
    expect(env.APPDATA).toBe('C:\\Temp\\ai-mate\\task-1\\appdata')
    expect(env.LOCALAPPDATA).toBe('C:\\Temp\\ai-mate\\task-1\\localappdata')
    expect(env.PATH).toBe('C:\\Tools')
    // 未列入白名单的变量（可能携带凭据）不得透传。
    expect(env.SECRET_TOKEN).toBeUndefined()
  })

  it('Windows 缺少 PATHEXT 时给出默认值，否则 .cmd 启动器无法解析', () => {
    const env = buildSandboxEnv({
      platform: 'win32',
      baseEnv: { SystemRoot: 'C:\\Windows' },
      temporary: 'C:\\Temp\\task',
      overrides: {},
    })
    expect(env.PATHEXT).toContain('.CMD')
  })

  it('非 Windows 平台只保留显式变量', () => {
    const env = buildSandboxEnv({
      platform: 'darwin',
      baseEnv: { SystemRoot: 'C:\\Windows', HOME: '/Users/real' },
      temporary: '/tmp/task',
      overrides: { PATH: '/usr/bin', HOME: '/tmp/task' },
    })
    expect(env.SystemRoot).toBeUndefined()
    expect(env.HOME).toBe('/tmp/task')
    expect(env.PATH).toBe('/usr/bin')
  })
})

describe('Windows 绿色版更新策略', () => {
  it('识别 portable 构建并给出手动覆盖指引', () => {
    expect(portableUpdateNotice('win32', { PORTABLE_EXECUTABLE_DIR: 'D:\\AI Mate' }))
      .toContain('Windows 绿色版')
    expect(portableUpdateNotice('win32', { PORTABLE_EXECUTABLE_FILE: 'D:\\AI Mate\\AI Mate.exe' }))
      .toContain('覆盖')
  })

  it('安装版与其它平台不拦截自动更新', () => {
    expect(portableUpdateNotice('win32', {})).toBeNull()
    expect(portableUpdateNotice('darwin', { PORTABLE_EXECUTABLE_DIR: 'x' })).toBeNull()
  })
})

describe('Python 解释器参数组装', () => {
  it('py 启动器把 -3 放在最前，再传 -B 与业务参数', () => {
    expect(buildPythonInvocation('C:\\Windows\\py.exe', ['-c', 'print(1)'], 'win32'))
      .toEqual(['-3', '-B', '-c', 'print(1)'])
  })

  it('Windows 普通 python.exe 不注入 POSIX resource 限制', () => {
    const args = buildPythonInvocation('C:\\Python311\\python.exe', ['-c', 'print(1)'], 'win32')
    expect(args).toEqual(['-B', '-c', 'print(1)'])
    expect(args.join(' ')).not.toContain('resource')
  })

  it('POSIX 下仍注入资源限制，保证与旧行为一致', () => {
    const args = buildPythonInvocation('/usr/bin/python3', ['-c', 'print(1)'], 'darwin')
    expect(args[0]).toBe('-B')
    expect(args[1]).toBe('-c')
    expect(args[2]).toContain('RLIMIT_CPU')
    expect(args[2]).toContain('print(1)')
  })

  it('非内联参数原样透传', () => {
    expect(buildPythonInvocation('C:\\Python311\\python.exe', ['script.py', '--flag'], 'win32'))
      .toEqual(['-B', 'script.py', '--flag'])
  })
})

describe('格式化命令风险规则', () => {
  it('拦截真正的磁盘格式化', () => {
    expect(isHighRiskShellCommand('Format-Volume -DriveLetter C')).toBe(true)
    expect(isHighRiskShellCommand('format C: /q')).toBe(true)
  })

  it('不误伤 git --format 与 npm run format', () => {
    expect(isHighRiskShellCommand('git log --format="%h %s"')).toBe(false)
    expect(isHighRiskShellCommand('npm run format')).toBe(false)
  })
})
