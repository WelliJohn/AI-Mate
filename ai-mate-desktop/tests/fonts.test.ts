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
    // 粗体随包字体为 OTF/CFF（pdfkit 支持且非 ttc 集合）。
    const file = resolveBundledFontFile('bold', (candidate) => candidate.endsWith('NotoSansSC-Bold.otf'))
    expect(file).toBeTruthy()
    expect(file!.endsWith('NotoSansSC-Bold.otf')).toBe(true)
  })
  it('returns null when no bundled font file exists', () => {
    expect(resolveBundledFontFile('regular', none)).toBeNull()
    expect(resolveBundledFontFile('bold', none)).toBeNull()
  })
  it('keeps the legacy resolveBundledChineseFont contract', () => {
    expect(resolveBundledChineseFont()).toBe(resolveBundledFontFile('regular'))
    expect(resolveBundledChineseFont()).toBeTruthy()
  })
  it('macOS 的 ttc 系统字体同样被过滤（pdfkit 不支持集合），仅在存在单文件候选时走系统字体', () => {
    const stack = resolveChineseFontStack({ platform: 'darwin', exists: (file) => file.includes('Hiragino Sans GB') })
    // 当前 mac 系统候选全部为 ttc，过滤后无系统单文件，随包字体又被 exists 排除 → fallback。
    expect(stack.origin).toBe('fallback')
    expect(stack.regular).toBeNull()
  })
  it('跳过 Windows 不被 pdfkit 支持的 .ttc 集合，回落到 ttf 系统字体', () => {
    // 仅 ttc 存在时：全部被过滤，进入 fallback（不会注册到必抛错的 ttc）。
    const ttcOnly = resolveChineseFontStack({ platform: 'win32', exists: (file) => file.endsWith('.ttc') })
    expect(ttcOnly.origin).toBe('fallback')
    expect(ttcOnly.regular).toBeNull()
    // 同时存在 ttf（simhei）时：选中 ttf 单文件而不是 ttc。
    const withTtf = resolveChineseFontStack({ platform: 'win32', exists: (file) => file.endsWith('.ttc') || file.endsWith('simhei.ttf') })
    expect(withTtf.regular?.name).toBe('SimHei')
    expect(withTtf.regular?.origin).toBe('system')
  })
  it('accepts SimHei as a Windows regular face', () => {
    const stack = resolveChineseFontStack({ platform: 'win32', exists: (file) => file.endsWith('simhei.ttf') })
    expect(stack.regular?.name).toBe('SimHei')
    expect(stack.regular?.origin).toBe('system')
  })
  it('falls back to Linux 单文件 ttf 字体（ttc 集合已被过滤）并在未知平台沿用同一列表', () => {
    const linux = resolveChineseFontStack({ platform: 'linux', exists: (file) => file.includes('DroidSansFallbackFull.ttf') })
    expect(linux.origin).toBe('system')
    expect(linux.regular?.name).toBe('Droid Sans Fallback')
    const unknown = resolveChineseFontStack({ platform: 'aix' as NodeJS.Platform, exists: (file) => file.includes('DroidSansFallbackFull.ttf') })
    expect(unknown.origin).toBe('system')
    expect(unknown.regular?.name).toBe('Droid Sans Fallback')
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
    // 随包目录与被过滤后的系统单文件候选都会记录。
    expect(stack.probed.length).toBeGreaterThan(0)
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
  it('ttc 系统字体被过滤后如实报告 fallback，不再假装解析到集合字体', () => {
    const stack = resolveChineseFontStack({ platform: 'win32', exists: (file) => file.endsWith('simsun.ttc') })
    const text = describeFontStack(stack)
    expect(text).toContain('Helvetica')
    expect(stack.origin).toBe('fallback')
  })
  it('keeps font stack resolution free of filesystem side effects', () => {
    const stack = resolveChineseFontStack({ platform: 'darwin', exists: none })
    expect(stack.probed.every((entry) => typeof entry === 'string')).toBe(true)
  })
})
