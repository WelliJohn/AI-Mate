import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { summarizeToolResult } from '../src/main/agent/executor'
import { formatCommandOutput } from '../src/main/tools/local'

let root = ''

beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-command-output-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('command error diagnostics', () => {
  it('preserves the complete module path and adds actionable guidance', () => {
    const missing = path.join(root, 'folder with spaces', 'missing-cli.js')
    const result = formatCommandOutput(`$ node ${missing}`, '', `Cannot find module '${missing}'\n命令退出码：1`)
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
