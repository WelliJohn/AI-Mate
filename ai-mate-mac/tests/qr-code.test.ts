/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { executeLocalTool, LOCAL_TOOLS, type LocalFileRecord } from '../src/main/tools/local'

let root = ''
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-qrcode-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('QR code generation', () => {
  it('generates a real PNG locally and tracks it as a result file', async () => {
    const files: LocalFileRecord[] = []
    const result = await executeLocalTool('generate_qr_code', { content: 'https://example.com/workbuddy?id=123', path: 'codes/工作二维码.png', size: 256, margin: 2 }, { workspace: root, roots: [root], allowShell: false, onFile: (file) => files.push(file) })
    const target = path.join(root, 'codes', '工作二维码.png')
    const png = fs.readFileSync(target)
    expect(result).toContain(target)
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    expect(png.length).toBeGreaterThan(500)
    expect(files).toMatchObject([{ path: target, created: true, purpose: 'result' }])
  })

  it('rejects invalid output paths and empty content', async () => {
    const context = { workspace: root, roots: [root], allowShell: false }
    await expect(executeLocalTool('generate_qr_code', { content: 'hello', path: 'qrcode.svg' }, context)).rejects.toThrow('.png')
    await expect(executeLocalTool('generate_qr_code', { content: '', path: 'qrcode.png' }, context)).rejects.toThrow('非空字符串')
  })

  it('registers the tool with a strict schema', () => {
    const tool = LOCAL_TOOLS.find((item) => item.name === 'generate_qr_code')
    expect(tool).toMatchObject({ strict: true, inputSchema: { required: ['content'], additionalProperties: false } })
  })
})
