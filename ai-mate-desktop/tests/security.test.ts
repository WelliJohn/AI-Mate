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
import { containsSensitiveCommandInput, insideRoot, isSensitivePath, normalizePath, redactSensitive, resolveAuthorizedPath } from '../src/main/services/security'
import { executeLocalTool } from '../src/main/tools/local'

// 只读沙箱语义依赖 macOS Seatbelt，Windows 无等价内核约束，该用例仅在 mac 运行。
const itMac = process.platform === 'darwin' ? it : it.skip

let root = ''
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-security-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('workspace security', () => {
  it('accepts files inside an authorized root', () => {
    expect(resolveAuthorizedPath('report/result.md', root, [root], true)).toBe(path.join(root, 'report/result.md'))
    expect(insideRoot(path.join(root, 'a'), root)).toBe(true)
  })
  it('blocks traversal and absolute paths outside the root', () => {
    expect(() => resolveAuthorizedPath('../secret.txt', root, [root], true)).toThrow('工作区')
    expect(() => resolveAuthorizedPath('/etc/passwd', root, [root])).toThrow('工作区')
    expect(insideRoot('/etc/passwd', root)).toBe(false)
  })
  // Windows 创建符号链接需要管理员权限或开发者模式，且边界语义不同，仅在 POSIX(macOS) 验证。
  itMac('blocks symlink escape', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-outside-'))
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret')
    fs.symlinkSync(outside, path.join(root, 'linked'))
    expect(() => resolveAuthorizedPath('linked/secret.txt', root, [root])).toThrow('符号链接')
    fs.rmSync(outside, { recursive: true, force: true })
  })
  itMac('normalizes traversal and symlinked ancestors before checking the boundary', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-normalized-'))
    try {
      expect(normalizePath(path.join(root, 'missing', '..', 'report.md'))).toBe(path.join(fs.realpathSync(root), 'report.md'))
      fs.symlinkSync(outside, path.join(root, 'linked'))
      expect(normalizePath('linked/report.md', root)).toBe(path.join(fs.realpathSync(outside), 'report.md'))
      expect(() => resolveAuthorizedPath('linked/report.md', root, [root], true)).toThrow('符号链接')
    } finally { fs.rmSync(outside, { recursive: true, force: true }) }
  })

  it('denies common key, certificate and credential resources', () => {
    for (const target of ['.env', 'keys/private.pem', '.ssh/id_ed25519', 'certificate.p12']) {
      expect(() => resolveAuthorizedPath(target, root, [root], true)).toThrow('敏感资源')
    }
    expect(containsSensitiveCommandInput("printf ok > report.txt; cat .env")).toBe(true)
    expect(containsSensitiveCommandInput('cat .aws/credentials')).toBe(true)
    expect(containsSensitiveCommandInput('cat .env.example')).toBe(false)
    expect(containsSensitiveCommandInput('curl https://example.com/report')).toBe(false)
    expect(containsSensitiveCommandInput('cat .env.example')).toBe(false)
    expect(resolveAuthorizedPath('.env.example', root, [root], true)).toBe(path.join(root, '.env.example'))
  })

  it('detects Windows backslash credential paths', () => {
    expect(containsSensitiveCommandInput('type C:\\Users\\me\\.ssh\\id_rsa')).toBe(true)
    expect(containsSensitiveCommandInput('Get-Content C:\\Users\\me\\.aws\\credentials')).toBe(true)
    expect(containsSensitiveCommandInput('type C:\\Users\\me\\.ssh\\id_rsa.pub')).toBe(false)
    expect(containsSensitiveCommandInput('Get-ChildItem C:\\Users\\me\\projects')).toBe(false)
  })

  it('allows public keys and public certificates while still denying private key material', () => {
    for (const target of ['id_ed25519.pub', '.ssh/id_rsa.pub', 'public.crt', 'public.cer', 'public.der', 'public.p7b']) {
      expect(isSensitivePath(target)).toBe(false)
    }
    for (const target of ['id_ed25519', '.ssh/id_rsa', 'private.pem', 'private.key', 'certificate.p12']) {
      expect(isSensitivePath(target)).toBe(true)
    }
    expect(containsSensitiveCommandInput('cat .ssh/id_ed25519.pub')).toBe(false)
    expect(containsSensitiveCommandInput('cat public.crt')).toBe(false)
    expect(containsSensitiveCommandInput('cat .ssh/id_ed25519')).toBe(true)
  })

  it('does not leak sensitive files through recursive workspace searches', async () => {
    fs.writeFileSync(path.join(root, '.env'), 'DO_NOT_LEAK=secret')
    fs.mkdirSync(path.join(root, '.ssh'))
    fs.writeFileSync(path.join(root, '.ssh', 'id_ed25519'), 'DO_NOT_LEAK')
    fs.writeFileSync(path.join(root, 'notes.txt'), 'ordinary workspace content')
    const result = await executeLocalTool('search_files', { query: 'DO_NOT_LEAK', path: '.' }, { workspace: root, roots: [root], allowShell: false })
    expect(result).toBe('未找到匹配内容')
  })

  itMac('allows reads but blocks writes for low-risk command roots in the sandbox', async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-readonly-command-'))
    const report = path.join(outside, 'report.txt')
    fs.writeFileSync(report, 'read only content')
    const context = { workspace: root, roots: [root, outside], sandboxReadOnlyRoots: [outside], allowShell: true }
    try {
      const read = await executeLocalTool('shell_exec', { command: `cat ${JSON.stringify(report)}` }, context)
      expect(read).toContain('read only content')
      const write = await executeLocalTool('shell_exec', { command: `printf changed > ${JSON.stringify(report)}` }, context)
      expect(write).toMatch(/operation not permitted|permission denied|read-only/i)
      expect(fs.readFileSync(report, 'utf8')).toBe('read only content')
    } finally {
      fs.rmSync(outside, { recursive: true, force: true })
    }
  })

  it('redacts credentials and email addresses', () => {
    expect(redactSensitive({ apiKey: 'secret-value', email: 'person@example.com' })).toEqual({ apiKey: '[REDACTED]', email: '[EMAIL]' })
  })

  it('recognizes lowercase and compound credential keys without truncating the key name', () => {
    // 小写 token:、复合键 CLIENT_SECRET= / client_secret: 都应被识别并完整保留键名。
    expect(redactSensitive('token: abc.def.ghi')).toBe('token=[REDACTED]')
    expect(redactSensitive('line\ntoken: lowercasetokenvalue')).toBe('line\ntoken=[REDACTED]')
    expect(redactSensitive('CLIENT_SECRET=supersecretvalue')).toBe('CLIENT_SECRET=[REDACTED]')
    expect(redactSensitive('client_secret: abc123')).toBe('client_secret=[REDACTED]')
    expect(redactSensitive('ACCESS_TOKEN=tok_v2_8899')).toBe('ACCESS_TOKEN=[REDACTED]')
    expect(redactSensitive('my_token: xyz')).toBe('my_token=[REDACTED]')
    // 不能再产出旧实现里的字面量 $1 残缺替换。
    expect(redactSensitive('CLIENT_SECRET=supersecretvalue')).not.toContain('$1')
    // 值被打码，密钥本体不外泄。
    expect(String(redactSensitive('CLIENT_SECRET=supersecretvalue'))).not.toContain('supersecretvalue')
  })

  it('does not treat usage and token-count fields as credentials', () => {
    // 与凭证无关、仅含 token 子串的计量/统计字段不应被整体打码。
    const payload = { maxTokens: 4096, tokenCount: 120, completionTokens: 20, name: 'demo' }
    expect(redactSensitive(payload)).toEqual(payload)
    // 纯字符串里的 max_tokens 参数提示不是键值凭证，保持原样。
    expect(redactSensitive('error: reduce max_tokens for this request')).toBe('error: reduce max_tokens for this request')
  })
})
