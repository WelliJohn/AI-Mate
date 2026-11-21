/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const { decryptString, encryptString, isEncryptionAvailable } = vi.hoisted(() => ({
  decryptString: vi.fn(),
  encryptString: vi.fn(),
  isEncryptionAvailable: vi.fn(),
}))

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable,
    encryptString,
    decryptString,
  },
}))

import {
  CredentialDecryptError,
  decryptSecret,
  encryptSecret,
  isCredentialDecryptError,
} from '../src/main/services/safe-vault'

describe('safe-vault', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    isEncryptionAvailable.mockReturnValue(true)
  })

  it('空密文返回空串，不触碰 safeStorage', () => {
    expect(decryptSecret(undefined)).toBe('')
    expect(decryptSecret(null)).toBe('')
    expect(decryptSecret('')).toBe('')
    expect(decryptString).not.toHaveBeenCalled()
  })

  it('加密结果转 base64', () => {
    encryptString.mockReturnValue(Buffer.from('cipher'))
    expect(encryptSecret('plain')).toBe(Buffer.from('cipher').toString('base64'))
  })

  it('safeStorage 解密失败时包装成可识别的 CredentialDecryptError，并带用途提示', () => {
    decryptString.mockImplementation(() => {
      throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.')
    })
    try {
      decryptSecret(Buffer.from('stale').toString('base64'), '模型凭证')
      throw new Error('应当抛出解密错误')
    } catch (error) {
      expect(error).toBeInstanceOf(CredentialDecryptError)
      expect(isCredentialDecryptError(error)).toBe(true)
      expect((error as Error).message).toContain('模型凭证')
      expect((error as Error).message).toContain('重新配置')
    }
  })

  it('云端登录类用途提示重新登录', () => {
    decryptString.mockImplementation(() => {
      throw new Error('decrypt failed')
    })
    expect(() => decryptSecret('xxx', '云端登录凭证')).toThrow(/重新登录/)
  })

  it('能识别未经过封装的原始 safeStorage 错误', () => {
    expect(isCredentialDecryptError(
      new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.'),
    )).toBe(true)
    expect(isCredentialDecryptError(new Error('网络不通'))).toBe(false)
  })

  it('安全存储不可用时抛 CredentialDecryptError', () => {
    isEncryptionAvailable.mockReturnValue(false)
    expect(() => encryptSecret('x')).toThrow(CredentialDecryptError)
    expect(() => decryptSecret('xxx')).toThrow(CredentialDecryptError)
  })
})
