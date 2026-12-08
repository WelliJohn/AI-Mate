#!/usr/bin/env node
/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

/**
 * 无第三方依赖的 PNG -> ICO 转换。
 * Vista+ 的 ICO 允许直接内嵌 PNG 数据，因此把多张不同尺寸的 PNG 写入 ICO 容器即可，
 * 避免引入 png-to-ico 等额外依赖。用法：node scripts/make-ico.mjs <input.png> <output.ico>
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { Jimp } from 'jimp'

const input = process.argv[2]
const output = process.argv[3]
if (!input || !output) {
  console.error('用法: node scripts/make-ico.mjs <input.png> <output.ico>')
  process.exit(1)
}

const sizes = [16, 24, 32, 48, 64, 128, 256]
const source = await Jimp.read(input)
const images = []
for (const size of sizes) {
  const resized = source.clone().scaleToFit({ w: size, h: size })
  const png = await resized.getBuffer('image/png')
  images.push({ size, png })
}

const header = Buffer.alloc(6)
header.writeUInt16LE(0, 0) // 保留，必须为 0
header.writeUInt16LE(1, 2) // 类型：1 = 图标
header.writeUInt16LE(images.length, 4)

const directory = Buffer.alloc(16 * images.length)
let offset = 6 + directory.length
const blobs = []
images.forEach((image, index) => {
  const entry = directory.subarray(index * 16, index * 16 + 16)
  entry.writeUInt8(image.size >= 256 ? 0 : image.size, 0) // 宽，256 用 0 表示
  entry.writeUInt8(image.size >= 256 ? 0 : image.size, 1) // 高
  entry.writeUInt8(0, 2) // 调色板数
  entry.writeUInt8(0, 3) // 保留
  entry.writeUInt16LE(1, 4) // 色彩平面
  entry.writeUInt16LE(32, 6) // 位深
  entry.writeUInt32LE(image.png.length, 8) // 数据大小
  entry.writeUInt32LE(offset, 12) // 数据偏移
  offset += image.png.length
  blobs.push(image.png)
})

await fs.mkdir(path.dirname(output), { recursive: true })
await fs.writeFile(output, Buffer.concat([header, directory, ...blobs]))
console.log(`ICO_OK ${output} (${images.length} sizes, ${sizes.join(',')})`)
