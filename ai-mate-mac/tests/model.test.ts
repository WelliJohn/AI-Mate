/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { ModelClient, parseToolArguments, completeWithEmptyRetry, EMPTY_RESULT_RETRIES, toStrictJsonSchema } from '../src/main/agent/model'
import { LOCAL_TOOLS } from '../src/main/tools/local'
import { AI_MATE_PROVIDER_NAME } from '../src/shared/providers'
import type { ProviderSettings } from '../src/shared/types'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function settings(_id?: string): ProviderSettings {
  return { name: AI_MATE_PROVIDER_NAME, baseURL: 'http://localhost:8080/v1', model: 'qwen-plus', hasApiKey: true, temperature: 0.3, maxTokens: 4096 }
}

function success(content = '完成'): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

describe('OpenAI-compatible providers', () => {
  it('sends authenticated requests to the AI-Mate gateway', async () => {
    const fetchMock = vi.fn().mockResolvedValue(success())
    vi.stubGlobal('fetch', fetchMock)
    const result = await new ModelClient(settings(), 'test-secret').complete([{ role: 'user', content: '你好' }])
    expect(result.content).toBe('完成')
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8080/v1/chat/completions')
    const init = fetchMock.mock.calls[0][1] as RequestInit
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-secret')
    const body = JSON.parse(String(init.body))
    expect(body.model).toBe('qwen-plus')
    expect(body.reasoning_effort).toBe('low')
  })
  it.each([
    ['fast', 'low'],
    ['thinking', 'medium'],
    ['max', 'high'],
  ] as const)('applies the %s execution mode to model reasoning', async (mode, effort) => {
    const fetchMock = vi.fn().mockResolvedValue(success())
    vi.stubGlobal('fetch', fetchMock)
    await new ModelClient(settings('openai'), 'secret').complete([{ role: 'user', content: '你好' }], [], undefined, false, 120000, undefined, mode)
    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body))
    expect(body.reasoning_effort).toBe(effort)
  })
  it('retries without reasoning_effort when a provider does not support it', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('{"error":"reasoning_effort unsupported"}', { status: 400 })).mockResolvedValueOnce(success())
    vi.stubGlobal('fetch', fetchMock)
    await new ModelClient(settings('openai'), 'secret').complete([{ role: 'user', content: '你好' }], [], undefined, false, 120000, undefined, 'max')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const secondBody = JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body))
    expect(secondBody.reasoning_effort).toBeUndefined()
  })
  it('accepts object-form tool arguments returned by compatible providers', async () => {
    const response = new Response(JSON.stringify({ choices: [{ message: { content: null, tool_calls: [{ id: 'call-1', function: { name: 'read_file', arguments: { path: 'report.md' } } }] } }] }), { status: 200 })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
    const result = await new ModelClient(settings('alibaba-bailian'), 'secret').complete([{ role: 'user', content: '读取文件' }])
    expect(result.toolCalls).toEqual([{ id: 'call-1', name: 'read_file', arguments: { path: 'report.md' } }])
  })
  it('recovers write_file arguments containing unescaped newlines', async () => {
    const argumentsJson = '{"path":"notes.md","content":"第一行\n第二行\t缩进"}'
    const response = new Response(JSON.stringify({ choices: [{ message: { content: null, tool_calls: [{ id: 'call-write', function: { name: 'write_file', arguments: argumentsJson } }] } }] }), { status: 200 })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
    const result = await new ModelClient(settings('deepseek'), 'secret').complete([{ role: 'user', content: '写入文件' }])
    expect(result.toolCalls[0]).toEqual({ id: 'call-write', name: 'write_file', arguments: { path: 'notes.md', content: '第一行\n第二行\t缩进' } })
  })
  it('recovers invalid JSON escapes in write_file content', () => {
    const source = String.raw`{"path":"notes.md","content":"C:\Users\alice\work; \d+"}`
    expect(parseToolArguments(source)).toEqual({ arguments: { path: 'notes.md', content: String.raw`C:\Users\alice\work; \d+` } })
  })
  it('returns malformed tool arguments to the executor instead of aborting the completion', async () => {
    const response = new Response(JSON.stringify({ choices: [{ message: { content: null, tool_calls: [{ id: 'call-write', function: { name: 'write_file', arguments: '{"path":"notes.md","content":"未闭合' } }] } }] }), { status: 200 })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
    const result = await new ModelClient(settings('deepseek'), 'secret').complete([{ role: 'user', content: '写入文件' }])
    expect(result.toolCalls[0]).toMatchObject({ id: 'call-write', name: 'write_file', arguments: {}, argumentError: '模型返回的工具参数不是有效 JSON', rawArguments: '{"path":"notes.md","content":"未闭合' })
  })
  it('constrains write_file calls with a strict JSON schema', async () => {
    const fetchMock = vi.fn().mockResolvedValue(success())
    vi.stubGlobal('fetch', fetchMock)
    const writeFile = LOCAL_TOOLS.find((tool) => tool.name === 'write_file')!
    await new ModelClient(settings('openai'), 'secret').complete([{ role: 'user', content: '写入文件' }], [writeFile])
    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body))
    expect(body.tools[0].function.strict).toBe(true)
    expect(body.tools[0].function.parameters).toMatchObject({ required: ['path', 'content', 'purpose'], additionalProperties: false })
  })
  it('constrains python_run calls with a strict JSON schema', async () => {
    const fetchMock = vi.fn().mockResolvedValue(success())
    vi.stubGlobal('fetch', fetchMock)
    const pythonRun = LOCAL_TOOLS.find((tool) => tool.name === 'python_run')!
    await new ModelClient(settings('openai'), 'secret').complete([{ role: 'user', content: '运行 Python' }], [pythonRun])
    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body))
    expect(body.tools[0].function.strict).toBe(true)
    expect(body.tools[0].function.parameters).toMatchObject({ required: ['code', 'network', 'cwd'], additionalProperties: false })
    expect(body.tools[0].function.parameters.properties.network.type).toEqual(['boolean', 'null'])
    expect(body.tools[0].function.parameters.properties.cwd.type).toEqual(['string', 'null'])
  })
  it('makes required properties complete and unique in every strict tool schema', () => {
    const assertSchema = (value: unknown, location: string) => {
      if (Array.isArray(value)) { value.forEach((item, index) => assertSchema(item, `${location}[${index}]`)); return }
      if (!value || typeof value !== 'object') return
      const schema = value as Record<string, unknown>
      if (schema.properties && typeof schema.properties === 'object' && !Array.isArray(schema.properties)) {
        const properties = Object.keys(schema.properties)
        expect(schema.required, `${location}.required`).toEqual(properties)
        expect(new Set(schema.required as string[]).size, `${location}.required duplicates`).toBe(properties.length)
        expect(schema.additionalProperties, `${location}.additionalProperties`).toBe(false)
      }
      for (const [key, nested] of Object.entries(schema)) if (key !== 'required') assertSchema(nested, `${location}.${key}`)
    }
    for (const tool of LOCAL_TOOLS.filter((item) => item.strict)) assertSchema(toStrictJsonSchema(tool.inputSchema), tool.name)
  })
  it('retries with the original schema when a provider rejects strict mode', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{"error":"bad params"}', { status: 400 }))
      .mockResolvedValueOnce(new Response('{"error":"strict unsupported"}', { status: 400 }))
      .mockResolvedValueOnce(success())
    vi.stubGlobal('fetch', fetchMock)
    const pythonRun = LOCAL_TOOLS.find((tool) => tool.name === 'python_run')!
    await new ModelClient(settings('deepseek'), 'secret').complete([{ role: 'user', content: '运行 Python' }], [pythonRun], undefined, false, 120000, undefined, 'fast')
    expect(fetchMock).toHaveBeenCalledTimes(3)
    // 第一次先移除 reasoning_effort，第二次再把 strict schema 降级为普通 schema。
    const secondBody = JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body))
    expect(secondBody.reasoning_effort).toBeUndefined()
    expect(secondBody.tools[0].function.strict).toBe(true)
    const thirdBody = JSON.parse(String((fetchMock.mock.calls[2][1] as RequestInit).body))
    expect(thirdBody.tools[0].function.strict).toBeUndefined()
    expect(thirdBody.tools[0].function.parameters.required).toEqual(['code'])
    expect(thirdBody.tools[0].function.parameters.properties.network.type).toBe('boolean')
  })
  it('retries JSON planning without response_format when a provider rejects it', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{"error":"bad params"}', { status: 400 }))
      .mockResolvedValueOnce(new Response('{"error":"response_format unsupported"}', { status: 400 }))
      .mockResolvedValueOnce(success('{"subtasks":[]}'))
    vi.stubGlobal('fetch', fetchMock)
    await new ModelClient(settings('volcengine-ark'), 'secret').complete([{ role: 'user', content: '拆解任务' }], [], undefined, true, 120000, undefined, 'fast')
    expect(fetchMock).toHaveBeenCalledTimes(3)
    const secondBody = JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body))
    expect(secondBody.reasoning_effort).toBeUndefined()
    expect(secondBody.response_format).toEqual({ type: 'json_object' })
    const thirdBody = JSON.parse(String((fetchMock.mock.calls[2][1] as RequestInit).body))
    expect(thirdBody.response_format).toBeUndefined()
  })
  it('reports authentication failures and successful validation through hooks', async () => {
    const onAuthFailure = vi.fn()
    const onSuccess = vi.fn()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('invalid token', { status: 401 })))
    await expect(new ModelClient(settings('openai'), 'secret', { onAuthFailure, onSuccess }).complete([{ role: 'user', content: 'test' }])).rejects.toThrow('401')
    expect(onAuthFailure).toHaveBeenCalledWith(expect.stringContaining('401'))
    expect(onSuccess).not.toHaveBeenCalled()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(success()))
    await new ModelClient(settings('openai'), 'secret', { onAuthFailure, onSuccess }).complete([{ role: 'user', content: 'test' }])
    expect(onSuccess).toHaveBeenCalledTimes(1)
  })
  it('sends image fallbacks as multimodal content', async () => {
    const fetchMock = vi.fn().mockResolvedValue(success('图片解析结果'))
    vi.stubGlobal('fetch', fetchMock)
    const result = await new ModelClient(settings('openai'), 'secret').describeImage({ data: 'aGVsbG8=', mimeType: 'image/jpeg' }, '提取图片文字')
    expect(result).toBe('图片解析结果')
    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body))
    expect(body.messages[1].content).toEqual([{ type: 'text', text: '提取图片文字' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,aGVsbG8=', detail: 'high' } }])
  })
  it('does not duplicate a full chat completions path', async () => {
    const fetchMock = vi.fn().mockResolvedValue(success())
    vi.stubGlobal('fetch', fetchMock)
    const config = { ...settings('openai'), baseURL: 'https://gateway.example.com/v1/chat/completions' }
    await new ModelClient(config, 'secret').complete([{ role: 'user', content: 'test' }])
    expect(fetchMock.mock.calls[0][0]).toBe(config.baseURL)
  })
  it('streams content, provider reasoning and incremental tool calls', async () => {
    const frames = [
      'data: {"choices":[{"delta":{"reasoning_content":"先理解任务"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"正在处理"}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call-1","function":{"name":"read_file","arguments":"{\\"path\\":"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"report.md\\"}"}}]}}]}\n\ndata: [DONE]\n\n',
    ]
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder()
        for (const frame of frames) controller.enqueue(encoder.encode(frame))
        controller.close()
      },
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })))
    const events: Array<{ type: string; delta?: string }> = []
    const result = await new ModelClient(settings('deepseek'), 'secret').complete([{ role: 'user', content: '读取' }], [], undefined, false, 120000, (event) => events.push(event))
    expect(result.content).toBe('正在处理')
    expect(result.toolCalls[0]).toEqual({ id: 'call-1', name: 'read_file', arguments: { path: 'report.md' } })
    expect(events).toContainEqual({ type: 'reasoning', delta: '先理解任务' })
    expect(events).toContainEqual({ type: 'content', delta: '正在处理' })
    expect(events).toContainEqual({ type: 'round_end', hasToolCalls: true })
  })
  it('reads non-streaming token usage and preserves a zero-credit settlement', async () => {
    const onUsage = vi.fn()
    const response = new Response(JSON.stringify({
      choices: [{ message: { content: '免费回答' } }],
      usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
      x_aimate: { creditCost: 0, quotedCreditCost: 0, costCapped: false, usageSource: 'reported', invocationNo: 'INV-FREE' },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
    const result = await new ModelClient(settings(), 'secret', { onUsage }).complete([{ role: 'user', content: '你好' }])
    expect(result.usage).toMatchObject({ promptTokens: 120, completionTokens: 30, totalTokens: 150, creditCost: 0, quotedCreditCost: 0, usageSource: 'reported', invocationNo: 'INV-FREE' })
    expect(onUsage).toHaveBeenCalledTimes(1)
    expect(onUsage).toHaveBeenCalledWith(result.usage)
  })
  it('uses the terminal settlement frame once without double-counting stream usage', async () => {
    const frames = [
      'data: {"choices":[{"delta":{"content":"回答"}}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":100,"completion_tokens":20,"total_tokens":120}}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":100,"completion_tokens":20,"total_tokens":120},"x_aimate":{"creditCost":27,"quotedCreditCost":40,"costCapped":true,"usageSource":"reported","invocationNo":"INV-STREAM"}}\n\ndata: [DONE]\n\n',
    ]
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder()
        for (const frame of frames) controller.enqueue(encoder.encode(frame))
        controller.close()
      },
    })
    const onUsage = vi.fn()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })))
    const result = await new ModelClient(settings(), 'secret', { onUsage }).complete([{ role: 'user', content: '你好' }], [], undefined, false, 120000, () => undefined)
    expect(result.content).toBe('回答')
    expect(result.usage).toMatchObject({ promptTokens: 100, completionTokens: 20, totalTokens: 120, creditCost: 27, quotedCreditCost: 40, costCapped: true, invocationNo: 'INV-STREAM' })
    expect(onUsage).toHaveBeenCalledTimes(1)
  })
  it('does not apply a total timeout after receiving stream output', async () => {
    vi.useFakeTimers()
    let streamController: ReadableStreamDefaultController<Uint8Array>
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { streamController = controller },
    })
    vi.stubGlobal('fetch', vi.fn().mockImplementation((_url, init: RequestInit) => {
      init.signal?.addEventListener('abort', () => streamController.error(new DOMException('Aborted', 'AbortError')))
      return Promise.resolve(new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }))
    }))
    const completion = new ModelClient(settings('deepseek'), 'secret').complete([{ role: 'user', content: '长时间思考' }], [], undefined, false, 20, () => undefined)
    await vi.advanceTimersByTimeAsync(0)
    const encoder = new TextEncoder()
    streamController!.enqueue(encoder.encode('data: {"choices":[{"delta":{"reasoning_content":"仍在思考"}}]}\n\n'))
    await vi.advanceTimersByTimeAsync(1000)
    streamController!.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"完成"}}]}\n\ndata: [DONE]\n\n'))
    streamController!.close()
    await expect(completion).resolves.toMatchObject({ content: '完成', toolCalls: [] })
  })
})

describe('empty result retry helper', () => {
  function emptyThenContent(timesEmpty: number, content: string) {
    let calls = 0
    const client = {
      complete: vi.fn(async () => {
        calls += 1
        return calls <= timesEmpty ? { content: '', toolCalls: [] } : { content, toolCalls: [] }
      }),
    } as unknown as ModelClient
    return { client, getCalls: () => calls }
  }
  it('returns the first response directly when it has content', async () => {
    const { client, getCalls } = emptyThenContent(0, '直接有效')
    const result = await completeWithEmptyRetry(client, [{ role: 'user', content: 'hi' }], undefined)
    expect(result.content).toBe('直接有效')
    expect(getCalls()).toBe(1)
  })
  it('retries empty responses and recovers', async () => {
    const retries: number[] = []
    const { client, getCalls } = emptyThenContent(1, '恢复后的内容')
    const result = await completeWithEmptyRetry(client, [{ role: 'user', content: 'hi' }], undefined, { onRetry: (attempt) => retries.push(attempt) })
    expect(result.content).toBe('恢复后的内容')
    expect(getCalls()).toBe(2)
    expect(retries).toEqual([1])
  })
  it('gives up after the configured retry budget and returns the empty result', async () => {
    const client = { complete: vi.fn(async () => ({ content: '   ', toolCalls: [] })) } as unknown as ModelClient
    const result = await completeWithEmptyRetry(client, [{ role: 'user', content: 'hi' }], undefined, { hint: '请重新输出' })
    expect(client.complete).toHaveBeenCalledTimes(1 + EMPTY_RESULT_RETRIES)
    expect(result.content.trim()).toBe('')
    const lastMessages = (client.complete.mock.calls.at(-1)?.[0] || []) as Array<{ role: string; content: string }>
    expect(lastMessages.at(-1)?.content).toBe('请重新输出')
  })
})
