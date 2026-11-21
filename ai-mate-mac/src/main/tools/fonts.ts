/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import path from 'node:path'

let cachedFontPath: string | null | undefined

/**
 * 解析随包分发的 Noto Sans SC（OFL，支持简体中文）TrueType 字体路径。
 * 优先用应用资源目录（打包后 resources/fonts），再回退源码资源目录（开发/测试）。
 * 返回 null 表示字体缺失，调用方应回退到 pdfkit 内置 Helvetica（中文会退化，仅兜底）。
 */
export function resolveBundledChineseFont(): string | null {
  if (cachedFontPath !== undefined) return cachedFontPath
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  const candidates = [
    // 打包后：electron-builder 把 extraResources 映射到 resources/fonts
    resourcesPath ? path.join(resourcesPath, 'fonts', 'NotoSansSC-Regular.ttf') : '',
    // 开发/单测：从编译产物 out/main/tools 回到项目根的 resources/fonts
    path.resolve(__dirname, '../../../resources/fonts/NotoSansSC-Regular.ttf'),
    // 测试经 vite 执行时 __dirname 可能落在 src 树，再补一个相对根的兜底
    path.resolve(process.cwd(), 'resources/fonts/NotoSansSC-Regular.ttf'),
  ].filter(Boolean)
  cachedFontPath = candidates.find((candidate) => fs.existsSync(candidate)) ?? null
  return cachedFontPath
}
