/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'

const { decryptString, encryptString, isEncryptionAvailable } = vi.hoisted(() => ({
  decryptString: vi.fn(),
  encryptString: vi.fn(),
  isEncryptionAvailable: vi.fn(),
}))

vi.mock('electron', () => ({
  safeStorage: { isEncryptionAvailable, encryptString, decryptString },
}))

import { ProviderStore, initProviderVault } from '../src/main/providers/provider-store'
import { ModelClient } from '../src/main/agent/model'
import { fetchProviderModels, testProviderConnection } from '../src/main/providers/provider-service'

const MOCK_PORT = 4010
const MOCK_KEY = 'sk-mock-local'
const BASE_URL = `http://127.0.0.1:${MOCK_PORT}/v1`
let mock: ChildProcess
let root: string

beforeAll(async () => {
  return new Promise((resolve, reject) => {
    mock = spawn(process.execPath, [path.join(os.tmpdir(), 'opencode', 'aimate-mock-server.mjs')], {
      env: { ...process.env, MOCK_PORT: String(MOCK_PORT), MOCK_API_KEY: MOCK_KEY },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    mock.stdout?.on('data', (d) => { if (String(d).includes('MOCK_READY')) resolve() })
    mock.stderr?.on('data', (d) => reject(new Error(String(d))))
    mock.on('exit', (code) => reject(new Error('mock exited early: ' + code)))
  })
})

afterAll(() => {
  mock.kill()
})

beforeEach(() => {
  vi.clearAllMocks()
  isEncryptionAvailable.mockReturnValue(true)
  encryptString.mockImplementation((plain: string) => Buffer.from(`enc:${plain}`))
  decryptString.mockImplementation((buf: Buffer) => Buffer.from(buf).toString('utf8').replace(/^enc:/, ''))
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aimate-link-'))
  initProviderVault(root)
})

describe('直连模式端到端（无后台 / 无网关）', () => {
  it('注册表 → ModelClient：非流式调用经 mock 返回', async () => {
    const store = new ProviderStore(root)
    const profile = store.create({
      name: '本地 Mock',
      kind: 'openai-compatible',
      baseURL: BASE_URL,
      apiKey: MOCK_KEY,
      models: [{ id: 'mock-chat', label: 'mock-chat' }],
      activeModelId: 'mock-chat',
    })
    const resolved = store.resolveActiveSettings()!
    expect(resolved.settings.model).toBe('mock-chat')
    expect(resolved.apiKey).toBe(MOCK_KEY)
    expect(profile.id).toBeTruthy()

    const client = new ModelClient(resolved.settings, resolved.apiKey)
    const result = await client.complete(
      [{ role: 'user', content: 'ping' }],
      [],
      undefined,
      false,
      15000,
      undefined,
      'fast',
    )
    expect(result.content).toContain('mock 非流式回复 OK')
  })

  it('SSE 流式：逐块聚合出完整内容并解析 usage', async () => {
    const store = new ProviderStore(root)
    store.create({
      name: '本地 Mock',
      kind: 'openai-compatible',
      baseURL: BASE_URL,
      apiKey: MOCK_KEY,
      models: [{ id: 'mock-chat', label: 'mock-chat' }],
      activeModelId: 'mock-chat',
    })
    const resolved = store.resolveActiveSettings()!
    const client = new ModelClient(resolved.settings, resolved.apiKey)
    const deltas: string[] = []
    const result = await client.complete(
      [{ role: 'user', content: 'stream me' }],
      [],
      undefined,
      false,
      15000,
      (event) => { if (event.type === 'content') deltas.push(event.delta) },
      'fast',
    )
    expect(deltas.join('')).toContain('本地 mock 的流式回复')
    expect(result.content).toContain('本地 mock 的流式回复')
    expect(result.usage?.totalTokens).toBe(20)
  })

  it('连通性测试与 /models 清单拉取', async () => {
    const test = await testProviderConnection({
      name: '本地 Mock',
      kind: 'openai-compatible',
      baseURL: BASE_URL,
      model: 'mock-chat',
      apiKey: MOCK_KEY,
    })
    expect(test.success).toBe(true)
    expect(test.latency).toBeGreaterThanOrEqual(0)

    const fetched = await fetchProviderModels(BASE_URL, MOCK_KEY)
    expect(fetched.supported).toBe(true)
    expect(fetched.models.map((m) => m.id)).toEqual(['mock-chat', 'mock-reasoner'])
  })

  it('错误 Key 被上游 401 拒绝（可诊断）', async () => {
    await expect(testProviderConnection({
      name: '本地 Mock',
      kind: 'openai-compatible',
      baseURL: BASE_URL,
      model: 'mock-chat',
      apiKey: 'wrong-key',
    })).rejects.toThrow(/401/)
  })
})
