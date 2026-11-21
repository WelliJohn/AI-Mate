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
})
