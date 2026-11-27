/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import { resolveAuthorizedPath } from '../services/security'

/** 文档配图输入：工作区内的图片路径，或 data URL（base64）。 */
export interface ImageInput {
  path?: string
  data?: string
  caption?: string
}

export interface ImageAsset {
  /** 展示说明。 */
  caption: string
  /** 原始字节，PDF 渲染使用。 */
  buffer: Buffer
  width: number
  height: number
  mime: 'image/png' | 'image/jpeg'
  /** 源文件路径（data URL 输入时为空），PPT 直接引用可避免二次拷贝。 */
  file?: string
  /** data URL（含前缀），PPT addImage 需要。 */
  dataUrl?: string
}

export const MAX_DOCUMENT_IMAGES = 8
const MAX_IMAGE_BYTES = 20 * 1024 * 1024
/** PDF / PPT 引擎都能稳定内嵌的格式；其它格式直接给出可执行的提示。 */
export const SUPPORTED_IMAGE_MIME = ['image/png', 'image/jpeg'] as const
export const SUPPORTED_IMAGE_LABEL = 'PNG / JPEG'

/** 纯 JS 解析 PNG / JPEG / GIF / BMP 的像素尺寸，避免引入额外二进制依赖。 */
export function imageDimensions(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 24) return null
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) { offset += 1; continue }
      const marker = buffer[offset + 1]
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue }
      const length = buffer.readUInt16BE(offset + 2)
      if (length < 2) return null
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) }
      }
      offset += 2 + length
    }
    return null
  }
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) }
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) return { width: buffer.readInt32LE(18), height: Math.abs(buffer.readInt32LE(22)) }
  return null
}

/** 通过文件头识别图片类型；不认的格式直接拒绝，避免把任意文件当图片塞进交付物。 */
export function detectImageMime(buffer: Buffer): ImageAsset['mime'] | null {
  if (buffer.length < 12) return null
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png'
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return 'image/jpeg'
  return null
}

function assetFromBuffer(buffer: Buffer, caption: string, file?: string, dataUrl?: string): ImageAsset | null {
  const mime = detectImageMime(buffer)
  if (!mime) return null
  const size = imageDimensions(buffer)
  if (!size || size.width <= 0 || size.height <= 0) return null
  return { caption, buffer, mime, width: size.width, height: size.height, file, dataUrl }
}

const DATA_URL = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/

/** 按等比缩放约束计算实际展示尺寸。 */
export function fitWithin(width: number, height: number, maxWidth: number, maxHeight: number): { width: number; height: number } {
  const scale = Math.min(maxWidth / width, maxHeight / height, 1)
  return { width: Math.round(width * scale * 100) / 100, height: Math.round(height * scale * 100) / 100 }
}

/**
 * 解析配图输入：路径必须落在授权工作区内（与其它文件工具同一套边界），
 * data URL 直接解码；不支持的格式抛出面向用户的错误。
 */
export function loadDocumentImages(inputs: unknown, workspace: string, roots: string[]): ImageAsset[] {
  const list = Array.isArray(inputs) ? inputs : []
  const assets: ImageAsset[] = []
  for (const raw of list.slice(0, MAX_DOCUMENT_IMAGES)) {
    const item = (raw && typeof raw === 'object' ? raw : {}) as ImageInput
    const caption = String(item.caption || '').slice(0, 200)
    if (typeof item.data === 'string' && item.data.trim()) {
      const match = item.data.trim().match(DATA_URL)
      if (!match) throw new Error('配图 data URL 必须是 PNG / JPEG 的 base64 内容')
      const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64')
      const asset = assetFromBuffer(buffer, caption, undefined, `data:image/${match[1] === 'jpg' ? 'jpeg' : match[1]};base64,${buffer.toString('base64')}`)
      if (!asset) throw new Error('配图内容不是可识别的图片格式')
      assets.push(asset)
      continue
    }
    if (typeof item.path === 'string' && item.path.trim()) {
      const file = resolveAuthorizedPath(item.path.trim(), workspace, roots, false)
      const stat = fs.statSync(file)
      if (!stat.isFile()) throw new Error(`配图不是普通文件：${item.path}`)
      if (stat.size > MAX_IMAGE_BYTES) throw new Error(`配图超过 ${MAX_IMAGE_BYTES / 1024 / 1024}MB 上限`)
      const buffer = fs.readFileSync(file)
      const asset = assetFromBuffer(buffer, caption, file)
      if (!asset) throw new Error(`暂不支持的配图格式：${file}（支持 ${SUPPORTED_IMAGE_LABEL}）`)
      assets.push(asset)
      continue
    }
    throw new Error('配图缺少 path 或 data 字段')
  }
  return assets
}
