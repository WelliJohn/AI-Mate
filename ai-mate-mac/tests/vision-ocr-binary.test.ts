/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const FAT_MAGIC = 0xcafebabe

describe('随包 macOS Vision OCR 助手', () => {
  it('是包含 arm64 与 x86_64 的通用二进制，Intel Mac 也能使用本机 OCR', () => {
    const binary = path.resolve(__dirname, '../resources/vision-ocr')
    expect(fs.existsSync(binary)).toBe(true)
    const header = fs.readFileSync(binary).subarray(0, 8)
    expect(header.readUInt32BE(0)).toBe(FAT_MAGIC)
    // fat_header：magic(4) + nfat_arch(4)，必须同时包含两个切片。
    expect(header.readUInt32BE(4)).toBe(2)
  })
})
