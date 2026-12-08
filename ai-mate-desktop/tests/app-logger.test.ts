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
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LOG_LINE_PREFIX,
  createAppLogger,
  createLogCrypto,
  installGlobalErrorCapture,
  loadOrCreateLogKey,
  redactLogText,
} from '../src/main/services/app-logger'

let root = ''
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'aimate-logger-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('log redaction', () => {
  it('masks bearer tokens', () => {
    const line = redactLogText('Authorization: Bearer abcdefghijklmnop')
    expect(line).not.toContain('abcdefghijklmnop')
    expect(line).toContain('[REDACTED]')
    expect(redactLogText('bearer 12345')).toContain('[REDACTED]')
  })
  it('masks sk-style api keys', () => {
    expect(redactLogText('key=sk-abcdefghijklmnop')).not.toContain('sk-abcdefghijklmnop')
    expect(redactLogText('sk-abcdefghijklmn1234')).toBe('[REDACTED]')
  })
  it('masks GitHub tokens', () => {
    const line = redactLogText('token ghp_ABCDEFGHIJKLMNOPQRST123456')
    expect(line).not.toContain('ghp_')
    expect(line).toContain('[REDACTED]')
  })
  it('masks AWS access key ids', () => {
    expect(redactLogText('AKIAIOSFODNN7EXAMPLE')).toBe('[REDACTED]')
  })
  it('masks JWT tokens', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefgh'
    expect(redactLogText(`jwt ${jwt}`)).not.toContain(jwt)
    expect(redactLogText(jwt)).toContain('[REDACTED-JWT]')
  })
  it('masks quoted JSON and key=value credential fields', () => {
    const line = redactLogText('{"apiKey":"sk-abcdefghijklmnop","model":"demo"}')
    expect(line).not.toContain('sk-abcdefghijklmnop')
    expect(line).toContain('"apiKey":"[REDACTED]"')
    expect(line).toContain('"model":"demo"')
    const kv = redactLogText('api_key=super-secret-value')
    expect(kv).not.toContain('super-secret-value')
    expect(kv).toContain('api_key=[REDACTED]')
  })
  it('masks webhook access tokens in urls', () => {
    const line = redactLogText('https://oapi.dingtalk.com/robot/send?access_token=abc123')
    expect(line).not.toContain('abc123')
    expect(line).toContain('access_token=[REDACTED]')
    expect(line).toContain('oapi.dingtalk.com')
  })
  it('masks encrypted safe: values', () => {
    expect(redactLogText('env: safe:Y2lwaGVydGV4dA==')).toBe('env: safe:[REDACTED]')
  })
  it('masks email addresses', () => {
    expect(redactLogText('send to wellijohn1991@gmail.com')).toContain('[EMAIL]')
    expect(redactLogText('wellijohn1991@gmail.com')).not.toContain('gmail')
  })
  it('masks bank card numbers', () => {
    expect(redactLogText('card 6222 0000 1111 2222')).toContain('[CARD]')
  })
  it('keeps ordinary text untouched', () => {
    expect(redactLogText('任务完成，耗时 1.2s')).toBe('任务完成，耗时 1.2s')
    expect(redactLogText(123)).toBe('123')
    expect(redactLogText(true)).toBe('true')
  })
  it('redacts secrets nested inside plain objects', () => {
    const line = redactLogText({ apiKey: 'sk-abcdefghijklmnop', model: 'demo', nested: { token: 'abc' } })
    expect(line).not.toContain('sk-abcdefghijklmnop')
    expect(line).toContain('[REDACTED]')
    expect(line).toContain('demo')
  })
  it('serialises errors with their stack and redacts secrets inside', () => {
    const line = redactLogText(new Error('失败 api_key=zzz'))
    expect(line).toContain('Error: 失败')
    expect(line).toContain('at ')
    expect(line).not.toContain('api_key=zzz')
  })
  it('strips trailing newlines so one log line stays one line', () => {
    expect(redactLogText('内容\n\n')).toBe('内容')
    expect(redactLogText('a\r\nb\r\n')).toBe('a\r\nb')
  })
})

describe('log encryption', () => {
  it('round-trips a line through AES-256-GCM', () => {
    const crypto = createLogCrypto(Buffer.alloc(32, 7))
    const line = crypto.encrypt('hello 世界')
    expect(line.startsWith(`${LOG_LINE_PREFIX}|`)).toBe(true)
    expect(crypto.decrypt(line)).toBe('hello 世界')
  })
  it('produces different ciphertext for identical content', () => {
    const crypto = createLogCrypto(Buffer.alloc(32, 7))
    expect(crypto.encrypt('same')).not.toBe(crypto.encrypt('same'))
  })
  it('fails to decrypt tampered ciphertext', () => {
    const crypto = createLogCrypto(Buffer.alloc(32, 7))
    const [prefix, iv, tag, ciphertext] = crypto.encrypt('secret content').split('|')
    const broken = Buffer.from(ciphertext, 'base64')
    broken[0] ^= 0xff
    expect(() => crypto.decrypt([prefix, iv, tag, broken.toString('base64')].join('|'))).toThrow()
  })
  it('rejects unknown formats and wrong key lengths', () => {
    const crypto = createLogCrypto(Buffer.alloc(32, 7))
    expect(() => crypto.decrypt('PLAINTEXT')).toThrow('未知的日志密文格式')
    expect(() => createLogCrypto(Buffer.alloc(16))).toThrow('32 字节')
  })
  it('creates a 0600 key file and reuses it afterwards', () => {
    const keyFile = path.join(root, 'app.log.key')
    const first = loadOrCreateLogKey(keyFile)
    expect(first).toHaveLength(32)
    if (process.platform !== 'win32') expect(fs.statSync(keyFile).mode & 0o777).toBe(0o600)
    expect(loadOrCreateLogKey(keyFile).equals(first)).toBe(true)
  })
  it('replaces a corrupt key file with a fresh one', () => {
    const keyFile = path.join(root, 'app.log.key')
    fs.writeFileSync(keyFile, 'short')
    expect(loadOrCreateLogKey(keyFile)).toHaveLength(32)
  })
})

describe('app logger', () => {
  it('writes encrypted lines without leaking plaintext to disk', () => {
    const logger = createAppLogger({ dir: root, sink: () => undefined })
    logger.info('api_key=super-secret-value 完成')
    const raw = fs.readFileSync(logger.file, 'utf8')
    expect(raw).toContain(`${LOG_LINE_PREFIX}|`)
    expect(raw).not.toContain('super-secret-value')
    expect(raw.trim().split('\n')).toHaveLength(1)
  })
  it('reads back decrypted lines', () => {
    const logger = createAppLogger({ dir: root, sink: () => undefined })
    logger.info('第一行')
    logger.warn('第二行')
    const lines = logger.readLines()
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('[info] 第一行')
    expect(lines[1]).toContain('[warn] 第二行')
  })
  it('records the level and timestamp in each line', () => {
    const logger = createAppLogger({ dir: root, sink: () => undefined })
    logger.error('boom')
    expect(logger.readLines()[0]).toMatch(/^\[\d{4}-\d{2}-\d{2}T[\d:.]+Z\] \[error\] boom$/)
  })
  it('emits only redacted content to the console sink', () => {
    const sink = vi.fn()
    const logger = createAppLogger({ dir: root, sink })
    logger.info('token=abcdef123456')
    expect(sink).toHaveBeenCalledOnce()
    const line = String(sink.mock.calls[0][1])
    expect(line).not.toContain('abcdef123456')
    expect(sink.mock.calls[0][0]).toBe('info')
  })
  it('supports injecting an external key', () => {
    const key = Buffer.alloc(32, 3)
    const logger = createAppLogger({ dir: root, key, sink: () => undefined })
    logger.info('自定义密钥')
    expect(createLogCrypto(key).decrypt(fs.readFileSync(logger.file, 'utf8').trim())).toContain('自定义密钥')
  })
  it('counts written lines', () => {
    const logger = createAppLogger({ dir: root, sink: () => undefined })
    expect(logger.count()).toBe(0)
    logger.info('a')
    logger.error('b')
    expect(logger.count()).toBe(2)
  })
  it('does not create files when disabled', () => {
    const logger = createAppLogger({ dir: root, enabled: false, sink: () => undefined })
    logger.info('不落盘')
    expect(fs.existsSync(logger.file)).toBe(false)
    expect(logger.readLines()).toEqual([])
  })
  it('rotates the file once it exceeds the size limit', () => {
    const logger = createAppLogger({ dir: root, maxBytes: 400, sink: () => undefined })
    for (let i = 0; i < 8; i += 1) logger.info(`第 ${i} 行的内容用于触发日志滚动`)
    expect(fs.existsSync(`${logger.file}.1`)).toBe(true)
    expect(logger.count()).toBe(8)
  })
  it('reports decryption failures instead of throwing', () => {
    const logger = createAppLogger({ dir: root, sink: () => undefined })
    logger.info('正常行')
    fs.appendFileSync(logger.file, 'AIMATE1|xx|yy|zz\n')
    expect(logger.readLines().at(-1)).toContain('[解密失败]')
  })
  it('surfaces key-file failures through onError instead of crashing', () => {
    const onError = vi.fn()
    const logger = createAppLogger({ dir: path.join(root, 'file-as-dir'), key: Buffer.alloc(10), onError, sink: () => undefined })
    logger.info('x')
    expect(onError).toHaveBeenCalled()
    expect(logger.readLines()).toEqual([])
  })
})

describe('global error capture', () => {
  it('records uncaughtExceptionMonitor events', () => {
    const emitter = new EventEmitter()
    const logger = createAppLogger({ dir: root, sink: () => undefined })
    const capture = installGlobalErrorCapture(logger, { emitter: emitter as never, label: 'main' })
    emitter.emit('uncaughtExceptionMonitor', new Error('爆炸了'))
    expect(logger.readLines()[0]).toContain('uncaughtException')
    expect(logger.readLines()[0]).toContain('爆炸了')
    capture.dispose()
  })
  it('records unhandledRejection reasons', () => {
    const emitter = new EventEmitter()
    const logger = createAppLogger({ dir: root, sink: () => undefined })
    installGlobalErrorCapture(logger, { emitter: emitter as never })
    emitter.emit('unhandledRejection', '字符串原因')
    expect(logger.readLines()[0]).toContain('unhandledRejection')
    expect(logger.readLines()[0]).toContain('字符串原因')
  })
  it('stops recording after dispose', () => {
    const emitter = new EventEmitter()
    const logger = createAppLogger({ dir: root, sink: () => undefined })
    const capture = installGlobalErrorCapture(logger, { emitter: emitter as never })
    emitter.emit('uncaughtExceptionMonitor', new Error('一'))
    capture.dispose()
    emitter.emit('uncaughtExceptionMonitor', new Error('二'))
    expect(logger.readLines()).toHaveLength(1)
  })
  it('writes to a logger that has no file backend when disabled', () => {
    const emitter = new EventEmitter()
    const sink = vi.fn()
    const logger = createAppLogger({ dir: root, enabled: false, sink })
    installGlobalErrorCapture(logger, { emitter: emitter as never })
    emitter.emit('uncaughtExceptionMonitor', new Error('boom'))
    expect(sink).toHaveBeenCalledOnce()
    expect(String(sink.mock.calls[0][1])).toContain('boom')
  })
})
