/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { describe, expect, it } from 'vitest'
import {
  parseMacCodesignOutput,
  parseWindowsSignatureStatus,
  releasePageUrl,
} from '../src/main/services/update-policy'

describe('构建签名识别', () => {
  it('Developer ID 签名可应用内更新', () => {
    const result = parseMacCodesignOutput([
      'Executable=/Applications/AI Mate.app/Contents/MacOS/AI Mate',
      'Identifier=com.aimate.app',
      'Authority=Developer ID Application: Example (TEAMID)',
      'Authority=Developer ID Certification Authority',
      'Authority=Apple Root CA',
    ].join('\n'))
    expect(result).toEqual({ signed: true, adhoc: false, manualUpdate: false })
  })

  it('ad-hoc 签名降级为手动更新', () => {
    expect(parseMacCodesignOutput('Signature=adhoc\nIdentifier=com.aimate.app'))
      .toEqual({ signed: false, adhoc: true, manualUpdate: true })
  })

  it('没有任何签名身份时降级为手动更新', () => {
    expect(parseMacCodesignOutput(''))
      .toEqual({ signed: false, adhoc: false, manualUpdate: true })
  })

  it('Windows Authenticode 仅 Valid 视为已签名', () => {
    expect(parseWindowsSignatureStatus('Valid'))
      .toEqual({ signed: true, adhoc: false, manualUpdate: false })
    expect(parseWindowsSignatureStatus('NotSigned'))
      .toEqual({ signed: false, adhoc: false, manualUpdate: false })
  })
})

describe('发布页地址', () => {
  it('指定版本时跳转对应 tag，并过滤非法输入', () => {
    expect(releasePageUrl('1.5.3')).toBe('https://github.com/WelliJohn/AI-Mate/releases/tag/v1.5.3')
    expect(releasePageUrl('v1.5.3')).toBe('https://github.com/WelliJohn/AI-Mate/releases/tag/v1.5.3')
    expect(releasePageUrl('../../evil')).toBe('https://github.com/WelliJohn/AI-Mate/releases/latest')
    expect(releasePageUrl()).toBe('https://github.com/WelliJohn/AI-Mate/releases/latest')
  })
})
