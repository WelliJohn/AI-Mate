/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const connect = vi.fn()
const listTools = vi.fn()
const close = vi.fn()

vi.mock('@modelcontextprotocol/sdk/client/index.js', () => ({
  Client: vi.fn(function (this: { connect: typeof connect; listTools: typeof listTools; close: typeof close }) {
    this.connect = connect
    this.listTools = listTools
    this.close = close
  }),
}))
vi.mock('@modelcontextprotocol/sdk/client/stdio.js', () => ({
  StdioClientTransport: vi.fn(function (this: unknown) { return this }),
  getDefaultEnvironment: () => ({}),
}))
vi.mock('@modelcontextprotocol/sdk/client/streamableHttp.js', () => ({
  StreamableHTTPClientTransport: vi.fn(),
}))

vi.mock('../src/main/services/safe-vault', () => ({
  decryptSecret: (value: string) => value,
}))

import { McpManager } from '../src/main/services/mcp'
import type { McpServerDraft } from '../src/shared/types'

beforeEach(() => {
  connect.mockReset()
  connect.mockResolvedValue(undefined)
  listTools.mockReset()
  listTools.mockResolvedValue({ tools: [{ name: 't1' }, { name: 't2' }] })
  close.mockReset()
  close.mockResolvedValue(undefined)
})

function draft(overrides: Partial<McpServerDraft> = {}): McpServerDraft {
  return {
    name: '测试 MCP',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', 'some-server'],
    env: {},
    url: '',
    enabled: true,
    ...overrides,
  }
}

describe('McpManager draft connection test', () => {
  it('connects a draft with a temporary id and always disconnects it afterwards', async () => {
    const manager = new McpManager()
    const result = await manager.testDraft(draft(), '/tmp/workspace')
    expect(result.toolCount).toBe(2)
    expect(connect).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
    // 临时连接不得残留，避免污染后续正式连接。
    const again = await manager.testDraft(draft(), '/tmp/workspace')
    expect(again.toolCount).toBe(2)
    expect(connect).toHaveBeenCalledTimes(2)
  })

  it('surfaces connection errors without leaving a cached connection', async () => {
    connect.mockRejectedValueOnce(new Error('spawn ENOENT'))
    const manager = new McpManager()
    await expect(manager.testDraft(draft(), '/tmp/workspace')).rejects.toThrow('ENOENT')
    // 失败后再次测试仍能正常建立，说明失败的临时连接没有被缓存。
    const retry = await manager.testDraft(draft(), '/tmp/workspace')
    expect(retry.toolCount).toBe(2)
    expect(connect).toHaveBeenCalledTimes(2)
  })

  it('rejects an http draft without a valid url', async () => {
    const manager = new McpManager()
    await expect(manager.testDraft(draft({ transport: 'http', command: '', url: 'not-a-url' }), '/tmp/workspace')).rejects.toThrow()
  })

  it('keeps a saved server connection separate from draft tests', async () => {
    const manager = new McpManager()
    await manager.testDraft(draft(), '/tmp/workspace')
    // 草稿测试使用临时 id，不应建立 id 为 saved-1 的正式连接。
    await expect(manager.callTool('mcp__saved_1__t1', {})).rejects.toThrow('MCP 工具不可用')
  })
})
