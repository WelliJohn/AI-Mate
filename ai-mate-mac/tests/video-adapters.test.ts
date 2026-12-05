/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { VideoGenerateInput, VideoProviderProfile } from '../src/shared/video-types'
import { dashscopeWanAdapter } from '../src/main/video/adapters/dashscope-wan'
import { volcengineSeedanceAdapter } from '../src/main/video/adapters/volcengine-seedance'

function profile(overrides: Partial<VideoProviderProfile> = {}): VideoProviderProfile {
  return {
    id: 'v1',
    name: '测试视频服务',
    kind: 'dashscope-wan',
    baseURL: 'https://dashscope.aliyuncs.com',
    model: 'wan2.7-t2v',
    hasApiKey: true,
    enabled: true,
    timeoutSeconds: 30,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

function input(overrides: Partial<VideoGenerateInput> = {}): VideoGenerateInput {
  return {
    prompt: '一只橘猫在阳光下伸懒腰',
    negativePrompt: '模糊，低分辨率',
    ratio: '16:9',
    resolution: '1080P',
    durationSeconds: 10,
    generateAudio: true,
    watermark: false,
    ...overrides,
  }
}

describe('文生视频适配器', () => {
  beforeEach(() => vi.restoreAllMocks())

  it('通义万相：提交异步任务并携带异步请求头与参数', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      output: { task_id: 'task-1', task_status: 'PENDING' },
    }), { status: 200 }))
    const taskId = await dashscopeWanAdapter.submit(profile(), 'sk-1', input(), fetchMock)
    expect(taskId).toBe('task-1')
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe('https://dashscope.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis')
    expect((init as RequestInit).headers).toMatchObject({
      Authorization: 'Bearer sk-1',
      'X-DashScope-Async': 'enable',
    })
    const body = JSON.parse(String((init as RequestInit).body))
    expect(body.model).toBe('wan2.7-t2v')
    expect(body.input).toMatchObject({ prompt: '一只橘猫在阳光下伸懒腰', negative_prompt: '模糊，低分辨率' })
    expect(body.parameters).toMatchObject({ resolution: '1080P', ratio: '16:9', duration: 10, watermark: false })
  })

  it('通义万相：轮询成功返回视频地址，失败透传原因', async () => {
    const success = vi.fn(async () => new Response(JSON.stringify({
      output: { task_status: 'SUCCEEDED', video_url: 'https://cdn.example.com/a.mp4' },
    }), { status: 200 }))
    await expect(dashscopeWanAdapter.poll(profile(), 'sk-1', 'task-1', success))
      .resolves.toEqual({ status: 'succeeded', videoUrl: 'https://cdn.example.com/a.mp4' })

    const failed = vi.fn(async () => new Response(JSON.stringify({
      output: { task_status: 'FAILED', code: 'InvalidParameter', message: '尺寸不匹配' },
    }), { status: 200 }))
    await expect(dashscopeWanAdapter.poll(profile(), 'sk-1', 'task-1', failed))
      .resolves.toMatchObject({ status: 'failed', message: '尺寸不匹配' })
  })

  it('通义万相：探活只把 401/403 视为失败', async () => {
    const notFound = vi.fn(async () => new Response('{}', { status: 404 }))
    await expect(dashscopeWanAdapter.probe(profile(), 'sk-1', notFound)).resolves.toBeUndefined()

    const unauthorized = vi.fn(async () => new Response(JSON.stringify({ message: 'invalid key' }), { status: 401 }))
    await expect(dashscopeWanAdapter.probe(profile(), 'bad', unauthorized)).rejects.toThrow(/鉴权失败|invalid key/)
  })

  it('火山 Seedance：提交文生视频任务并规范化参数', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 'cgt-1' }), { status: 200 }))
    const taskId = await volcengineSeedanceAdapter.submit(
      profile({ kind: 'volcengine-seedance', baseURL: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seedance-2-5-260628' }),
      'ark-1',
      input({ resolution: '480P', durationSeconds: 30, generateAudio: false, watermark: true }),
      fetchMock,
    )
    expect(taskId).toBe('cgt-1')
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe('https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks')
    const body = JSON.parse(String((init as RequestInit).body))
    expect(body.model).toBe('doubao-seedance-2-5-260628')
    expect(body.content[0].text).toContain('避免出现：模糊，低分辨率')
    expect(body).toMatchObject({ resolution: '480p', ratio: '16:9', duration: 30, generate_audio: false, watermark: true })
  })

  it('火山 Seedance：轮询成功与超时', async () => {
    const success = vi.fn(async () => new Response(JSON.stringify({
      status: 'succeeded',
      content: { video_url: 'https://cdn.example.com/b.mp4' },
    }), { status: 200 }))
    await expect(volcengineSeedanceAdapter.poll(
      profile({ kind: 'volcengine-seedance', baseURL: 'https://ark.cn-beijing.volces.com/api/v3' }),
      'ark-1',
      'cgt-1',
      success,
    )).resolves.toEqual({ status: 'succeeded', videoUrl: 'https://cdn.example.com/b.mp4' })

    const expired = vi.fn(async () => new Response(JSON.stringify({ status: 'expired' }), { status: 200 }))
    await expect(volcengineSeedanceAdapter.poll(
      profile({ kind: 'volcengine-seedance', baseURL: 'https://ark.cn-beijing.volces.com/api/v3' }),
      'ark-1',
      'cgt-1',
      expired,
    )).resolves.toMatchObject({ status: 'failed', message: '任务已超时' })
  })
})
