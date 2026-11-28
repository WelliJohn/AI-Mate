/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { safeStorage } from 'electron'

/**
 * 安全存储统一封装。
 *
 * 背景：Electron safeStorage 用操作系统原生密钥箱加密——macOS 为 Keychain、
 * Windows 为 DPAPI、Linux 为 libsecret，密钥与系统用户/签名身份绑定。
 * ad-hoc 签名的应用重新打包后签名标识会变化，或用户清理过系统密钥箱，
 * 都会导致旧密文无法解密并抛出
 * "Error while decrypting the ciphertext provided to safeStorage.decryptString"。
 * 这类错误应被识别为「凭证已失效、需要重新登录/重新配置」，而不是让任务整体崩溃。
 */

/** 解密失败：密文损坏、签名或系统密钥箱变化导致无法还原。 */
export class CredentialDecryptError extends Error {
  constructor(
    /** 凭证用途，用于给出可执行的提示，如「模型凭证」「云端登录凭证」。 */
    readonly purpose: string,
    cause?: unknown,
  ) {
    const reason = process.platform === 'darwin' ? '签名或钥匙串变化' : '签名或系统密钥箱变化'
    const hint = purpose.includes('登录') || purpose.includes('云端')
      ? `本地${purpose}已失效（${reason}），请退出后重新登录`
      : `本地${purpose}已失效（${reason}），请重新配置`
    super(hint)
    this.name = 'CredentialDecryptError'
    if (cause !== undefined) (this as Error & { cause?: unknown }).cause = cause
  }
}

export function isEncryptionAvailable(): boolean {
  return safeStorage.isEncryptionAvailable()
}

export function encryptSecret(plain: string): string {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new CredentialDecryptError('安全存储')
  }
  return safeStorage.encryptString(plain).toString('base64')
}

/** 空密文视为未配置，返回空串而不是报错。 */
export function decryptSecret(encrypted: string | undefined | null, purpose = '凭证'): string {
  if (!encrypted) return ''
  if (!safeStorage.isEncryptionAvailable()) {
    throw new CredentialDecryptError(purpose)
  }
  try {
    return safeStorage.decryptString(Buffer.from(encrypted, 'base64'))
  } catch (error) {
    throw new CredentialDecryptError(purpose, error)
  }
}

/** 识别 safeStorage 解密类错误（含未经过本封装直接调用时抛出的原始错误）。 */
export function isCredentialDecryptError(error: unknown): boolean {
  if (error instanceof CredentialDecryptError) return true
  const message = error instanceof Error ? error.message : String(error)
  return /decrypting the ciphertext|safeStorage|decryptString/i.test(message)
}
