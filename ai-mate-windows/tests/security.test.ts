import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { insideRoot, redactSensitive, resolveAuthorizedPath } from '../src/main/services/security'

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
  it('blocks symlink escape', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-outside-'))
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret')
    fs.symlinkSync(outside, path.join(root, 'linked'))
    expect(() => resolveAuthorizedPath('linked/secret.txt', root, [root])).toThrow('符号链接')
    fs.rmSync(outside, { recursive: true, force: true })
  })
  it('redacts credentials and email addresses', () => {
    expect(redactSensitive({ apiKey: 'secret-value', email: 'person@example.com' })).toEqual({ apiKey: '[REDACTED]', email: '[EMAIL]' })
  })

  it('recognizes lowercase and compound credential keys without truncating the key name', () => {
    expect(redactSensitive('token: abc.def.ghi')).toBe('token=[REDACTED]')
    expect(redactSensitive('line\ntoken: lowercasetokenvalue')).toBe('line\ntoken=[REDACTED]')
    expect(redactSensitive('CLIENT_SECRET=supersecretvalue')).toBe('CLIENT_SECRET=[REDACTED]')
    expect(redactSensitive('client_secret: abc123')).toBe('client_secret=[REDACTED]')
    expect(redactSensitive('ACCESS_TOKEN=tok_v2_8899')).toBe('ACCESS_TOKEN=[REDACTED]')
    expect(redactSensitive('my_token: xyz')).toBe('my_token=[REDACTED]')
    expect(redactSensitive('CLIENT_SECRET=supersecretvalue')).not.toContain('$1')
    expect(String(redactSensitive('CLIENT_SECRET=supersecretvalue'))).not.toContain('supersecretvalue')
  })

  it('does not treat usage and token-count fields as credentials', () => {
    const payload = { maxTokens: 4096, tokenCount: 120, completionTokens: 20, name: 'demo' }
    expect(redactSensitive(payload)).toEqual(payload)
    expect(redactSensitive('error: reduce max_tokens for this request')).toBe('error: reduce max_tokens for this request')
  })
})
