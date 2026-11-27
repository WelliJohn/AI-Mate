/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import path from 'node:path'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { redactSensitive } from './security'

/** 日志密文行前缀 + 版本号；格式：AIMATE1|<iv>|<tag>|<ciphertext>（均为 base64）。 */
export const LOG_LINE_PREFIX = 'AIMATE1'
const ALGORITHM = 'aes-256-gcm'
const KEY_BYTES = 32
const IV_BYTES = 12

// 凭证键名的 JSON 形态（redactSensitive 只覆盖 `key=value` / `key: value` 无引号键名）。
const JSON_SECRET_KEYS = 'api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|secret|token|webhook'
const jsonSecretPattern = new RegExp(`("(?:[A-Za-z0-9_-]*(?:${JSON_SECRET_KEYS}))"\\s*:\\s*)"[^"]*"`, 'gi')

/**
 * 日志脱敏：在 redactSensitive 之上补齐常见令牌形态与 URL 查询参数，
 * 保证任何落盘内容都不含可用凭证。
 */
export function redactLogText(input: unknown): string {
  let text = typeof input === 'string' ? input : safeStringify(input)
  text = text
    // JSON 形态的凭证字段：{"apiKey":"sk-..."}
    .replace(jsonSecretPattern, '$1"[REDACTED]"')
    // Authorization 头 / Bearer 令牌
    .replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\bBasic\s+[A-Za-z0-9+/=]{8,}/gi, 'Basic [REDACTED]')
    // 常见密钥前缀：OpenAI / Anthropic 风格 sk-、GitHub ghp_、AWS AKIA
    .replace(/\b(?:sk|ak|rk|pk|xoxb|glpat)-[A-Za-z0-9_-]{12,}\b/g, '[REDACTED]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[REDACTED]')
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED]')
    // JWT 三段式令牌
    .replace(/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g, '[REDACTED-JWT]')
    // Webhook / 机器人回调地址中的令牌参数
    .replace(/\b(access_token|token|key|signature|sign|timestamp)=([^&\s"']+)/gi, '$1=[REDACTED]')
    // 已加密标记的值（safe: 前缀）同样遮蔽，避免日志暴露密文结构
    .replace(/\bsafe:[A-Za-z0-9+/=]{8,}/g, 'safe:[REDACTED]')
    // 邮箱与卡号
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[EMAIL]')
    .replace(/\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/g, '[CARD]')
  return String(redactSensitive(text)).replace(/[\r\n]+$/g, '')
}

function safeStringify(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}\n${value.stack || ''}`
  if (typeof value === 'object' && value !== null) {
    try {
      return JSON.stringify(redactSensitive(value)) ?? String(value)
    } catch {
      return String(value)
    }
  }
  return String(value)
}

/** 读取（不存在则创建）0600 权限的日志密钥文件。 */
export function loadOrCreateLogKey(keyFile: string): Buffer {
  fs.mkdirSync(path.dirname(keyFile), { recursive: true })
  if (fs.existsSync(keyFile)) {
    const existing = fs.readFileSync(keyFile)
    if (existing.length === KEY_BYTES) return existing
  }
  const key = randomBytes(KEY_BYTES)
  fs.writeFileSync(keyFile, key, { mode: 0o600 })
  try { fs.chmodSync(keyFile, 0o600) } catch { /* Windows 无 POSIX 语义，忽略 */ }
  return key
}

export interface LogCrypto {
  encrypt(plain: string): string
  decrypt(line: string): string
}

/** AES-256-GCM 逐行加密：密文自含 iv 与认证标签，篡改即解密失败。 */
export function createLogCrypto(key: Buffer): LogCrypto {
  if (key.length !== KEY_BYTES) throw new Error(`日志密钥必须是 ${KEY_BYTES} 字节`)
  return {
    encrypt: (plain: string) => {
      const iv = randomBytes(IV_BYTES)
      const cipher = createCipheriv(ALGORITHM, key, iv)
      const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
      const tag = cipher.getAuthTag()
      return [LOG_LINE_PREFIX, iv.toString('base64'), tag.toString('base64'), ciphertext.toString('base64')].join('|')
    },
    decrypt: (line: string) => {
      const [prefix, iv, tag, ciphertext] = line.trim().split('|')
      if (prefix !== LOG_LINE_PREFIX) throw new Error('未知的日志密文格式')
      const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(String(iv), 'base64'))
      decipher.setAuthTag(Buffer.from(String(tag), 'base64'))
      return Buffer.concat([decipher.update(Buffer.from(String(ciphertext), 'base64')), decipher.final()]).toString('utf8')
    },
  }
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface AppLoggerOptions {
  /** 日志目录（app.log / app.log.key 放在该目录下）。 */
  dir: string
  /** 关闭后不再落盘（仅保留脱敏 API，便于测试与按需启用）。 */
  enabled?: boolean
  /** 单文件上限，超过后滚动为 app.log.1（保留最近一轮）。 */
  maxBytes?: number
  /** 注入密钥（测试用）；不传则从目录内密钥文件读取或创建。 */
  key?: Buffer
  /** 附加输出通道（默认 console；测试可注入空实现）。 */
  sink?: (level: LogLevel, line: string) => void
  onError?: (error: unknown) => void
}

export interface AppLogger {
  debug(...args: unknown[]): void
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
  /** 日志文件绝对路径。 */
  readonly file: string
  /** 解密读取现有行（诊断与测试用；仅供主进程内调用）。 */
  readLines(limit?: number): string[]
  /** 已写入的行数。 */
  count(): number
}

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024

export function createAppLogger(options: AppLoggerOptions): AppLogger {
  const enabled = options.enabled !== false
  const file = path.join(options.dir, 'app.log')
  const keyFile = path.join(options.dir, 'app.log.key')
  const maxBytes = options.maxBytes || DEFAULT_MAX_BYTES
  const onError = options.onError || (() => undefined)
  const sink = options.sink || ((level: LogLevel, line: string) => {
    // 控制台仅回显已脱敏内容；打包版可通过日志文件排查问题。
    const write = level === 'error' || level === 'warn' ? console.error : console.log
    write(line)
  })
  let crypto: LogCrypto | undefined
  let written = 0

  const ensureCrypto = (): LogCrypto | undefined => {
    if (!enabled) return undefined
    if (!crypto) {
      try {
        crypto = createLogCrypto(options.key || loadOrCreateLogKey(keyFile))
      } catch (error) {
        onError(error)
        return undefined
      }
    }
    return crypto
  }

  const rotate = (): void => {
    try {
      if (!fs.existsSync(file) || fs.statSync(file).size < maxBytes) return
      const rotated = `${file}.1`
      if (fs.existsSync(rotated)) fs.rmSync(rotated)
      fs.renameSync(file, rotated)
    } catch (error) {
      onError(error)
    }
  }

  const write = (level: LogLevel, args: unknown[]): void => {
    const plain = `[${new Date().toISOString()}] [${level}] ${args.map((item) => redactLogText(item)).join(' ')}`
    sink(level, plain)
    const active = ensureCrypto()
    if (!active) return
    try {
      rotate()
      fs.mkdirSync(options.dir, { recursive: true })
      fs.appendFileSync(file, `${active.encrypt(plain)}\n`, { mode: 0o600 })
      written += 1
    } catch (error) {
      onError(error)
    }
  }

  return {
    debug: (...args) => write('debug', args),
    info: (...args) => write('info', args),
    warn: (...args) => write('warn', args),
    error: (...args) => write('error', args),
    file,
    readLines: (limit = 500) => {
      const active = ensureCrypto()
      if (!active || !fs.existsSync(file)) return []
      const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-limit)
      return lines.map((line) => {
        try {
          return active.decrypt(line)
        } catch {
          return '[解密失败] 可能被篡改或密钥不匹配'
        }
      })
    },
    count: () => written,
  }
}

export interface GlobalErrorCaptureOptions {
  /**
   * 事件源，默认 process。测试注入 EventEmitter 以触发 uncaughtExceptionMonitor / unhandledRejection。
   * 用 monitor 事件是刻意的：只记录、不接管异常，保留 Electron 原有的崩溃提示与退出行为。
   */
  emitter?: Pick<NodeJS.Process, 'on'> & { on(event: string, listener: (...args: unknown[]) => void): unknown }
  /** 附加标识，便于区分多处安装。 */
  label?: string
}

export interface GlobalErrorCapture {
  dispose(): void
}

export function installGlobalErrorCapture(logger: Pick<AppLogger, 'error'>, options: GlobalErrorCaptureOptions = {}): GlobalErrorCapture {
  const emitter = (options.emitter || process) as { on(event: string, listener: (...args: unknown[]) => void): unknown; off?(event: string, listener: (...args: unknown[]) => void): unknown; removeListener?(event: string, listener: (...args: unknown[]) => void): unknown }
  const label = options.label || 'global'
  const describe = (error: unknown): string => (error instanceof Error ? `${error.name}: ${error.message}\n${error.stack || ''}` : String(error))
  const onUncaught = (...args: unknown[]) => logger.error(`[${label}] uncaughtException: ${describe(args[0])}`)
  const onRejection = (...args: unknown[]) => logger.error(`[${label}] unhandledRejection: ${describe(args[0])}`)
  emitter.on('uncaughtExceptionMonitor', onUncaught)
  emitter.on('unhandledRejection', onRejection)
  return {
    dispose: () => {
      const target = emitter as { off?: (event: string, listener: (...args: unknown[]) => void) => unknown; removeListener?: (event: string, listener: (...args: unknown[]) => void) => unknown }
      const remove = target.off ? target.off.bind(target) : target.removeListener ? target.removeListener.bind(target) : undefined
      remove?.('uncaughtExceptionMonitor', onUncaught)
      remove?.('unhandledRejection', onRejection)
    },
  }
}
