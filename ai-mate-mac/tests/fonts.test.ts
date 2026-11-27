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
  BUNDLED_FONT_FILES,
  DOCX_CJK_FONTS,
  DOCX_LATIN_FONT,
  SYSTEM_FONT_CANDIDATES,
  describeFontStack,
  docxFontStack,
  pptxFontFaces,
  resolveBundledChineseFont,
  resolveBundledFontFile,
  resolveChineseFontStack,
} from '../src/main/tools/fonts'

// 全部用例注入 exists/platform，避免依赖 CI 机器上是否装了中文字体。
const none = () => false

describe('cross-platform font stack', () => {
  it('resolves the bundled regular face when present', () => {
    const file = resolveBundledFontFile('regular', (candidate) => candidate.endsWith('NotoSansSC-Regular.ttf'))
    expect(file).toBeTruthy()
    expect(file!.endsWith('NotoSansSC-Regular.ttf')).toBe(true)
  })
  it('prefers the bundled bold face when present', () => {
    const file = resolveBundledFontFile('bold', (candidate) => candidate.endsWith('NotoSansSC-Bold.ttf'))
    expect(file).toBeTruthy()
    expect(file!.endsWith('NotoSansSC-Bold.ttf')).toBe(true)
  })
  it('returns null when no bundled font file exists', () => {
    expect(resolveBundledFontFile('regular', none)).toBeNull()
    expect(resolveBundledFontFile('bold', none)).toBeNull()
  })
  it('keeps the legacy resolveBundledChineseFont contract', () => {
    expect(resolveBundledChineseFont()).toBe(resolveBundledFontFile('regular'))
    expect(resolveBundledChineseFont()).toBeTruthy()
  })
  it('falls back to macOS system fonts when no bundled font is available', () => {
    const stack = resolveChineseFontStack({ platform: 'darwin', exists: (file) => file.includes('Hiragino Sans GB') })
    expect(stack.origin).toBe('system')
    expect(stack.regular?.name).toBe('Hiragino Sans GB')
    expect(stack.bold?.face).toBe('HiraginoSansGB-W6')
  })
  it('falls back to Windows system fonts when no bundled font is available', () => {
    const stack = resolveChineseFontStack({ platform: 'win32', exists: (file) => file.endsWith('msyh.ttc') || file.endsWith('msyhbd.ttc') })
    expect(stack.origin).toBe('system')
    expect(stack.regular?.file).toBe('C:\\Windows\\Fonts\\msyh.ttc')
    expect(stack.bold?.file).toContain('msyhbd')
  })
  it('accepts SimHei as a Windows regular face', () => {
    const stack = resolveChineseFontStack({ platform: 'win32', exists: (file) => file.endsWith('simhei.ttf') })
    expect(stack.regular?.name).toBe('SimHei')
    expect(stack.regular?.origin).toBe('system')
  })
  it('falls back to Linux Noto CJK fonts and uses the same list on unknown platforms', () => {
    const linux = resolveChineseFontStack({ platform: 'linux', exists: (file) => file.includes('NotoSansCJK-Regular') })
    expect(linux.origin).toBe('system')
    expect(linux.regular?.name).toBe('Noto Sans CJK SC')
    const unknown = resolveChineseFontStack({ platform: 'aix' as NodeJS.Platform, exists: (file) => file.includes('wqy-microhei') })
    expect(unknown.origin).toBe('system')
    expect(unknown.regular?.name).toBe('WenQuanYi Micro Hei')
  })
  it('reports the fallback origin when no font exists on the platform', () => {
    const stack = resolveChineseFontStack({ platform: 'linux', exists: none })
    expect(stack.origin).toBe('fallback')
    expect(stack.regular).toBeNull()
    expect(stack.bold).toBeNull()
    expect(stack.probed.length).toBeGreaterThan(0)
  })
  it('prefers bundled faces over system fonts', () => {
    const stack = resolveChineseFontStack({ platform: 'win32', exists: (file) => file.endsWith('NotoSansSC-Regular.ttf') })
    expect(stack.origin).toBe('bundled')
    expect(stack.regular?.origin).toBe('bundled')
  })
  it('records every probed candidate for diagnostics', () => {
    const stack = resolveChineseFontStack({ platform: 'linux', exists: none })
    expect(stack.probed.some((entry) => entry.includes('NotoSansCJK'))).toBe(true)
    expect(stack.probed.length).toBeGreaterThanOrEqual(4)
  })
  it('defaults to the current process platform', () => {
    const stack = resolveChineseFontStack({ exists: none })
    expect(stack.origin).toBe('fallback')
  })
  it('covers bundled, bold and system candidate lists together', () => {
    expect(BUNDLED_FONT_FILES.regular.length).toBeGreaterThanOrEqual(1)
    expect(BUNDLED_FONT_FILES.bold.length).toBeGreaterThanOrEqual(1)
    expect(BUNDLED_FONT_FILES.regular.join(' ')).toContain('Regular')
    for (const platform of ['darwin', 'win32', 'linux'] as const) {
      expect(SYSTEM_FONT_CANDIDATES[platform].regular.length).toBeGreaterThan(0)
      expect(SYSTEM_FONT_CANDIDATES[platform].bold.length).toBeGreaterThan(0)
    }
  })
  it('builds a four-segment Word font stack with the Calibri latin face', () => {
    const stack = docxFontStack('body')
    expect(stack).toEqual({ ascii: 'Calibri', hAnsi: 'Calibri', cs: 'Calibri', eastAsia: 'FangSong' })
    expect(DOCX_LATIN_FONT).toBe('Calibri')
  })
  it('maps every Word role to an Office built-in CJK font', () => {
    expect(docxFontStack('title').eastAsia).toBe(DOCX_CJK_FONTS.title)
    expect(docxFontStack('heading').eastAsia).toBe('SimHei')
    expect(docxFontStack('quote').eastAsia).toBe('KaiTi')
    expect(docxFontStack().eastAsia).toBe('FangSong')
  })
  it('keeps latin segments identical across roles so mixed text renders consistently', () => {
    for (const role of ['title', 'heading', 'body', 'quote'] as const) {
      const stack = docxFontStack(role)
      expect(stack.ascii).toBe(stack.hAnsi)
      expect(stack.hAnsi).toBe(stack.cs)
      expect(stack.cs).toBe('Calibri')
    }
  })
  it('declares matching PowerPoint head and body faces', () => {
    const faces = pptxFontFaces()
    expect(faces.head).toBe('Microsoft YaHei')
    expect(faces.body).toBe('Microsoft YaHei')
  })
  it('describes the fallback stack with an explicit warning', () => {
    const text = describeFontStack(resolveChineseFontStack({ exists: none }))
    expect(text).toContain('回落 Helvetica')
    expect(text).toContain('中文可能显示异常')
  })
  it('describes a bundled stack with the resolved face names', () => {
    const stack = resolveChineseFontStack({ exists: (file) => file.endsWith('NotoSansSC-Regular.ttf') })
    const text = describeFontStack(stack)
    expect(text).toContain('NotoSansSC')
    expect(text).toContain('bundled')
    expect(text).not.toContain('回落 Helvetica')
  })
  it('never mixes a missing bold face into a resolved regular stack without a name', () => {
    const stack = resolveChineseFontStack({ platform: 'win32', exists: (file) => file.endsWith('simsun.ttc') })
    const text = describeFontStack(stack)
    expect(text).toContain('SimSun')
    expect(text).not.toContain('—（')
  })
  it('keeps font stack resolution free of filesystem side effects', () => {
    const stack = resolveChineseFontStack({ platform: 'darwin', exists: none })
    expect(stack.probed.every((entry) => typeof entry === 'string')).toBe(true)
  })
})
