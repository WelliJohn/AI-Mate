/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToolExecutor } from '../src/main/agent/executor'
import type { ModelClient, ModelMessage, ModelTool } from '../src/main/agent/model'
import { McpManager } from '../src/main/services/mcp'
import { Store } from '../src/main/services/store'
import { LOCAL_TOOLS } from '../src/main/tools/local'

let root = ''
let store: Store

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-tool-schema-'))
  store = new Store(root)
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(root, { recursive: true, force: true })
})

function session() {
  return store.createSession({ id: 'session', title: '参数校验', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
}

describe('unified tool argument schema validation', () => {
  it('executes valid create_document arguments without any correction request', async () => {
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'valid-document', name: 'create_document', arguments: { title: '有效文档', filename: 'valid.md', format: 'md', sections: [{ heading: '结论', content: '正常生成' }] } }] }
        return { content: '文档已生成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    const result = await executor.run(session(), 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'create_document'), new AbortController().signal)
    expect(result).toBe('文档已生成')
    expect(calls).toBe(2)
    expect(fs.readFileSync(path.join(store.defaultWorkspace, 'valid.md'), 'utf8')).toContain('正常生成')
  })

  it('treats null optional strict fields as omitted before local validation', async () => {
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'nullable-qr', name: 'generate_qr_code', arguments: { content: 'https://example.com', path: null, size: null, margin: null } }] }
        return { content: '二维码已生成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    const result = await executor.run(session(), 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'generate_qr_code'), new AbortController().signal)
    expect(result).toBe('二维码已生成')
    expect(fs.existsSync(path.join(store.defaultWorkspace, 'qrcode.png'))).toBe(true)
  })

  it('rejects malformed create_document JSON without model-based correction', async () => {
    let calls = 0
    const model = {
      complete: async (messages: ModelMessage[]) => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'bad-document', name: 'create_document', arguments: {}, argumentError: '模型返回的工具参数不是有效 JSON', rawArguments: '{"title":"错误报告","format":"md"' }] }
        expect(messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'bad-document' })
        expect(String(messages.at(-1)?.content)).toContain('不是有效 JSON')
        return { content: '已返回参数错误', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    const result = await executor.run(session(), 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'create_document'), new AbortController().signal)
    expect(result).toBe('已返回参数错误')
    expect(calls).toBe(2)
    expect(store.getSession('session').activityLog?.find((activity) => activity.label === 'create_document')?.status).toBe('failed')
  })

  it('rejects invalid create_document fields without converting them', async () => {
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'invalid-document', name: 'create_document', arguments: { title: '类型错误', filename: 'types.md', format: 'markdown', sections: 'not-an-array' } }] }
        return { content: '未生成文档', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    const result = await executor.run(session(), 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'create_document'), new AbortController().signal)
    expect(result).toBe('未生成文档')
    expect(calls).toBe(2)
    expect(fs.existsSync(path.join(store.defaultWorkspace, 'types.md'))).toBe(false)
  })

  it('rejects invalid ordinary tool arguments without a repair flow', async () => {
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'bad-read', name: 'read_file', arguments: { path: 123 } }] }
        return { content: '读取参数错误', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    const result = await executor.run(session(), 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'read_file'), new AbortController().signal)
    expect(result).toBe('读取参数错误')
    expect(calls).toBe(2)
    expect(store.getSession('session').activityLog?.find((activity) => activity.label === 'read_file')?.status).toBe('failed')
  })

  it('validates MCP arguments without repairing or invoking the tool', async () => {
    const tool: ModelTool = { name: 'mcp__demo__lookup', description: '测试 MCP 工具', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false } }
    const callTool = vi.fn().mockResolvedValue('MCP_RESULT')
    const mcp = { callTool } as unknown as McpManager
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'bad-mcp', name: tool.name, arguments: { query: 42 } }] }
        return { content: 'MCP 参数错误', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, mcp, () => model, () => undefined)
    const result = await executor.run(session(), 'run', [], [tool], new AbortController().signal)
    expect(result).toBe('MCP 参数错误')
    expect(calls).toBe(2)
    expect(callTool).not.toHaveBeenCalled()
  })

  it('coerces string-typed web_fetch scalars instead of failing schema validation', async () => {
    const server = http.createServer((_request, response) => {
      response.setHeader('Content-Type', 'text/html; charset=utf-8')
      response.end('<html><head><title>类型收敛</title></head><body><article><h1>抓取成功</h1></article></body></html>')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    try {
      let calls = 0
      const model = {
        complete: async () => {
          calls += 1
          if (calls === 1) return { content: '', toolCalls: [{ id: 'string-fetch', name: 'web_fetch', arguments: { url: `http://127.0.0.1:${port}/`, timeout: '20000', max_content_length: '5242880', allow_local_urls: 'true' } }] }
          return { content: '抓取完成', toolCalls: [] }
        },
      } as unknown as ModelClient
      // allow_local_urls 开启内网抓取需要一次授权，这里直接放行以聚焦参数收敛。
      const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined, async () => 'once')
      const result = await executor.run(session(), 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'web_fetch'), new AbortController().signal)
      expect(result).toBe('抓取完成')
      expect(calls).toBe(2)
      expect(store.getSession('session').activityLog?.find((activity) => activity.label === 'web_fetch')?.status).toBe('completed')
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('keeps rejecting non-coercible scalar types instead of silently converting them', async () => {
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'bad-fetch', name: 'web_fetch', arguments: { url: 'https://example.com', timeout: 'abc' } }] }
        return { content: '参数错误', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    const result = await executor.run(session(), 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'web_fetch'), new AbortController().signal)
    expect(result).toBe('参数错误')
    expect(calls).toBe(2)
    expect(store.getSession('session').activityLog?.find((activity) => activity.label === 'web_fetch')?.status).toBe('failed')
  })
})
