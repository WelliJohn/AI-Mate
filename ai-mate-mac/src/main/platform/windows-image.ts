/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { Jimp } from 'jimp'

/**
 * Windows 上用纯 JS 的 jimp 替代 mac 的 sips：读取图片，按最长边等比缩放，
 * 输出基线 JPEG Buffer 供多模态模型使用。HEIC 等 jimp 不支持的格式会明确报错，
 * 提示用户先转换为 PNG/JPG。
 */
export async function transcodeJpegWindows(inputPath: string, maxEdge: number, quality: number): Promise<Buffer> {
  let image: Awaited<ReturnType<typeof Jimp.read>>
  try {
    image = await Jimp.read(inputPath)
  } catch (error) {
    throw new Error(`图片解码失败（Windows 内置转码仅支持 PNG/JPG/BMP/GIF/TIFF，HEIC 请先转换）：${error instanceof Error ? error.message : String(error)}`)
  }
  image.scaleToFit({ w: maxEdge, h: maxEdge })
  const buffer = await image.getBuffer('image/jpeg', { quality })
  if (buffer.length > 20 * 1024 * 1024) throw new Error('图片压缩后仍超过视觉解析大小上限')
  return buffer
}
