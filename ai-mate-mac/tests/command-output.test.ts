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
import { summarizeToolResult } from '../src/main/agent/executor'
import { executeLocalTool } from '../src/main/tools/local'

// 命令执行用例依赖 macOS Seatbelt 沙箱，Windows 走不同执行路径，限定 mac 运行。
const itMac = process.platform === 'darwin' ? it : it.skip

let root = ''

beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-command-output-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('command error diagnostics', () => {
  itMac('preserves the complete module path and adds actionable guidance', async () => {
    const missing = path.join(root, 'folder with spaces', 'missing-cli.js')
    const result = await executeLocalTool('run_command', { command: 'node', args: [missing] }, { workspace: root, roots: [root], allowShell: true })
    expect(result).toContain(`Cannot find module '${missing}'`)
    expect(result).toContain('请检查配置中的脚本路径和依赖安装目录')
    expect(result).toContain('command 与 args')
  })

  it('keeps both the beginning and the complete error tail for long tool output', () => {
    const error = `Error: Cannot find module '${path.join(root, 'folder with spaces', 'missing-cli.js')}'`
    const result = summarizeToolResult(`command start${'x'.repeat(3000)}${error}`)
    expect(result).toContain('command start')
    expect(result).toContain(error)
    expect(result).toContain('中间内容已省略')
  })
})
