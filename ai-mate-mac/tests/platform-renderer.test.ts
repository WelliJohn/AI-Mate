/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  getDesktopPlatform,
  hasPrimaryModifier,
  isMac,
  isWindows,
  keyStoreName,
  modKeyLabel,
  osDisplayName,
  fileManagerName,
  setDesktopPlatform,
} from '../src/shared/platform'

describe('渲染层平台工具', () => {
  beforeEach(() => setDesktopPlatform(undefined))
  afterEach(() => setDesktopPlatform(undefined))

  it('未注入平台时按运行环境回退，bootstrap 注入后切换平台', () => {
    // 单元测试在不同 OS runner 上运行，回退值应等于当前 process.platform。
    expect(getDesktopPlatform()).toBe(process.platform)
    setDesktopPlatform('win32')
    expect(isWindows()).toBe(true)
    expect(isMac()).toBe(false)
    setDesktopPlatform('linux')
    expect(isMac()).toBe(false)
    expect(getDesktopPlatform()).toBe('linux')
  })

  it('各平台的密钥箱名称准确，不再对 Windows 用户说钥匙串', () => {
    setDesktopPlatform('darwin')
    expect(keyStoreName()).toContain('钥匙串')
    setDesktopPlatform('win32')
    expect(keyStoreName()).toContain('DPAPI')
    expect(keyStoreName()).not.toContain('钥匙串')
    setDesktopPlatform('linux')
    expect(keyStoreName()).toContain('密钥环')
  })

  it('修饰键与系统名称按平台输出', () => {
    setDesktopPlatform('darwin')
    expect(modKeyLabel()).toBe('⌘')
    expect(osDisplayName()).toBe('macOS')
    expect(fileManagerName()).toBe('Finder')
    setDesktopPlatform('win32')
    expect(modKeyLabel()).toBe('Ctrl')
    expect(osDisplayName()).toBe('Windows')
    expect(fileManagerName()).toBe('资源管理器')
  })

  it('主修饰键判定：mac 用 meta，Windows/Linux 用 ctrl', () => {
    setDesktopPlatform('darwin')
    expect(hasPrimaryModifier({ metaKey: true, ctrlKey: false } as KeyboardEvent)).toBe(true)
    expect(hasPrimaryModifier({ metaKey: false, ctrlKey: true } as KeyboardEvent)).toBe(false)
    setDesktopPlatform('win32')
    expect(hasPrimaryModifier({ metaKey: true, ctrlKey: false } as KeyboardEvent)).toBe(false)
    expect(hasPrimaryModifier({ metaKey: false, ctrlKey: true } as KeyboardEvent)).toBe(true)
  })
})
