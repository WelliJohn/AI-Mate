/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import path from 'node:path'

/**
 * 跨平台中文字体栈。
 *
 * 目标：同一份导出代码在 macOS / Windows / Linux 上都能拿到可商用、可嵌入的中文字体，
 * 而不是像旧实现那样只认一个随包文件 + 一个 mac 系统路径（Windows 上直接退到 Helvetica，
 * 中文全部变成方框）。解析顺序固定为：随包字体 → 当前平台系统字体 → 引擎内置兜底字体。
 */

export type FontWeight = 'regular' | 'bold'

export interface FontFace {
  /** 注册名：PDF 内引用名，或 Office 的字体名。 */
  readonly name: string
  /** 字体文件绝对路径；系统字体可能带 `face`（ttc 集合中的字面）。 */
  readonly file: string
  readonly face?: string
  readonly weight: FontWeight
  readonly origin: 'bundled' | 'system'
}

export interface ChineseFontStack {
  regular: FontFace | null
  bold: FontFace | null
  /** 解析来源，便于诊断与测试断言。 */
  origin: 'bundled' | 'system' | 'fallback'
  /** 实际探测过的候选项（用于日志/诊断）。 */
  probed: string[]
}

/** 随包字体：Noto Sans SC（OFL，可商用、可随安装包分发）。常规为 TTF，粗体为 OTF/CFF（pdfkit 均支持，且都不是 ttc 集合）。 */
export const BUNDLED_FONT_FILES: Record<FontWeight, string[]> = {
  regular: ['NotoSansSC-Regular.ttf', 'NotoSansSC-Medium.ttf'],
  bold: ['NotoSansSC-Bold.otf', 'NotoSansSC-SemiBold.ttf', 'NotoSansSC-Bold.ttf'],
}

interface SystemCandidate {
  name: string
  file: string
  face?: string
}

/** 各平台系统字体候选（按优先级排序）。mac/Windows/Linux 均覆盖常规与粗体。 */
export const SYSTEM_FONT_CANDIDATES: Record<'darwin' | 'win32' | 'linux', Record<FontWeight, SystemCandidate[]>> = {
  darwin: {
    regular: [
      { name: 'Hiragino Sans GB', file: '/System/Library/Fonts/Hiragino Sans GB.ttc', face: 'HiraginoSansGB-W3' },
      { name: 'Heiti SC', file: '/System/Library/Fonts/STHeiti Light.ttc', face: 'STHeiti-Light' },
      { name: 'PingFang SC', file: '/System/Library/Fonts/PingFang.ttc', face: 'PingFang SC' },
    ],
    bold: [
      { name: 'Hiragino Sans GB', file: '/System/Library/Fonts/Hiragino Sans GB.ttc', face: 'HiraginoSansGB-W6' },
      { name: 'Heiti SC', file: '/System/Library/Fonts/STHeiti Medium.ttc', face: 'STHeiti-Medium' },
      { name: 'PingFang SC', file: '/System/Library/Fonts/PingFang.ttc', face: 'PingFang SC' },
    ],
  },
  win32: {
    regular: [
      { name: 'Microsoft YaHei', file: 'C:\\Windows\\Fonts\\msyh.ttc', face: 'Microsoft YaHei' },
      { name: 'SimHei', file: 'C:\\Windows\\Fonts\\simhei.ttf' },
      { name: 'SimSun', file: 'C:\\Windows\\Fonts\\simsun.ttc', face: 'SimSun' },
    ],
    bold: [
      { name: 'Microsoft YaHei', file: 'C:\\Windows\\Fonts\\msyhbd.ttc', face: 'Microsoft YaHei' },
      { name: 'SimHei', file: 'C:\\Windows\\Fonts\\simhei.ttf' },
      { name: 'SimSun', file: 'C:\\Windows\\Fonts\\simsun.ttc', face: 'SimSun' },
    ],
  },
  linux: {
    regular: [
      { name: 'Noto Sans CJK SC', file: '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', face: 'NotoSansCJKsc-Regular' },
      { name: 'Noto Sans CJK SC', file: '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc', face: 'NotoSansCJKsc-Regular' },
      { name: 'WenQuanYi Micro Hei', file: '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc' },
      { name: 'Droid Sans Fallback', file: '/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf' },
    ],
    bold: [
      { name: 'Noto Sans CJK SC Bold', file: '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc', face: 'NotoSansCJKsc-Bold' },
      { name: 'Noto Sans CJK SC Bold', file: '/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc', face: 'NotoSansCJKsc-Bold' },
      { name: 'WenQuanYi Micro Hei', file: '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc' },
    ],
  },
}

/** 兜底字体名（引擎/Office 内置，不需要文件）：PDF 引擎用 Helvetica，Office 用系统内置中文字体。 */
export const FALLBACK_FONT_NAMES: Record<FontWeight, string> = { regular: 'Helvetica', bold: 'Helvetica-Bold' }

type Exists = (file: string) => boolean

/** 随包字体目录：打包后在 resources/fonts，开发/单测在项目根 resources/fonts。 */
function bundledFontDirectories(): string[] {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  return [
    ...(resourcesPath ? [path.join(resourcesPath, 'fonts')] : []),
    path.resolve(__dirname, '../../../resources/fonts'),
    path.resolve(__dirname, '../../../../resources/fonts'),
    path.resolve(process.cwd(), 'resources/fonts'),
  ]
}

/** 在随包字体目录里查找第一个存在的字体文件。 */
export function resolveBundledFontFile(weight: FontWeight = 'regular', exists: Exists = fs.existsSync): string | null {
  for (const directory of bundledFontDirectories()) {
    for (const name of BUNDLED_FONT_FILES[weight]) {
      const candidate = path.join(directory, name)
      if (exists(candidate)) return candidate
    }
  }
  return null
}

/** 旧接口保留：解析随包 Noto Sans SC 常规字面（PDF/Word 依赖方仍可调用）。 */
export function resolveBundledChineseFont(): string | null {
  return resolveBundledFontFile('regular')
}

function platformCandidates(platform: NodeJS.Platform, weight: FontWeight): SystemCandidate[] {
  if (platform === 'darwin' || platform === 'win32' || platform === 'linux') {
    // pdfkit 不支持 .ttc 字体集合（注册直接抛 "Not a supported font format"），
    // 系统候选中的 ttc 必须剔除，否则粗体静默回退 Helvetica，标题/表头中文无字形且
    // 文本提取乱码（Windows 系统中文字体几乎都是 ttc）。ttf/otf 单文件候选保留。
    return SYSTEM_FONT_CANDIDATES[platform][weight].filter((candidate) => !candidate.file.toLowerCase().endsWith('.ttc'))
  }
  return SYSTEM_FONT_CANDIDATES.linux[weight].filter((candidate) => !candidate.file.toLowerCase().endsWith('.ttc'))
}

export interface FontStackOptions {
  platform?: NodeJS.Platform
  exists?: Exists
}

/**
 * 解析完整的中文字体栈（常规 + 粗体）。
 * 只要平台能给出任一字体，PDF 导出即可保证中文不退化；两者都拿不到时才回落到引擎内置字体。
 */
export function resolveChineseFontStack(options: FontStackOptions = {}): ChineseFontStack {
  const platform = options.platform ?? process.platform
  const exists = options.exists ?? fs.existsSync
  const probed: string[] = []
  const resolve = (weight: FontWeight): FontFace | null => {
    const bundled = resolveBundledFontFile(weight, exists)
    if (bundled) {
      probed.push(bundled)
      // OTF/CFF 粗体与 TTF 常规字面注册名区分，便于 PDF 内引用。
      const faceName = bundled.toLowerCase().endsWith('.otf') ? 'NotoSansSC-Bold' : (weight === 'bold' ? 'NotoSansSC Bold' : 'NotoSansSC')
      return { name: faceName, file: bundled, weight, origin: 'bundled' }
    }
    for (const candidate of platformCandidates(platform, weight)) {
      probed.push(candidate.file)
      if (exists(candidate.file)) return { ...candidate, weight, origin: 'system' }
    }
    return null
  }
  const regular = resolve('regular')
  const bold = resolve('bold')
  if (!regular && !bold) return { regular: null, bold: null, origin: 'fallback', probed }
  return { regular, bold, origin: regular?.origin === 'bundled' || bold?.origin === 'bundled' ? 'bundled' : 'system', probed }
}

/**
 * Word 字体栈（四段式 rFonts）：ascii/hAnsi/cs 用跨平台拉丁字体，eastAsia 用 Office 双端内置中文字体。
 * Mac 版 Office 与 Windows Office 均内置 宋体/黑体/仿宋/楷体，避免旧实现只写 eastAsia、
 * 拉丁字符回退到默认西文字体的不一致问题。
 */
export interface DocxFontStack {
  ascii: string
  hAnsi: string
  cs: string
  eastAsia: string
}

/** Office 双端内置中文字体（补齐标题 / 正文 / 引用的完整映射）。 */
export const DOCX_CJK_FONTS = {
  title: 'SimSun',
  heading: 'SimHei',
  body: 'FangSong',
  quote: 'KaiTi',
} as const

export const DOCX_LATIN_FONT = 'Calibri'

export type DocxFontRole = keyof typeof DOCX_CJK_FONTS

export function docxFontStack(role: DocxFontRole = 'body'): DocxFontStack {
  return { ascii: DOCX_LATIN_FONT, hAnsi: DOCX_LATIN_FONT, cs: DOCX_LATIN_FONT, eastAsia: DOCX_CJK_FONTS[role] }
}

/** PowerPoint 字体：双端都随 Office/系统提供，主题层统一声明，单页不再各自写字体。 */
export function pptxFontFaces(): { head: string; body: string } {
  return { head: 'Microsoft YaHei', body: 'Microsoft YaHei' }
}

/** 供诊断日志使用：一行说明当前字体栈来源。 */
export function describeFontStack(stack: ChineseFontStack): string {
  if (stack.origin === 'fallback') return '字体栈：无中文字体，回落 Helvetica（中文可能显示异常）'
  return `字体栈：${stack.regular?.name ?? '—'} / ${stack.bold?.name ?? stack.regular?.name ?? '—'}（${stack.origin}）`
}
