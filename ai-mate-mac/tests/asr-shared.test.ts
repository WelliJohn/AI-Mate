/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { describe, expect, it } from 'vitest'
import { buildXfyunAuthUrl, frameText } from '../src/main/asr/adapters/xfyun'
import { meetingAudioUrl, meetingStatusLabel, minutesToMarkdown, speakerTone } from '../src/shared/meeting'

describe('讯飞鉴权 URL', () => {
  it('按 hmac-sha256 签名并携带 authorization/date/host 参数', () => {
    const date = new Date('2026-01-02T03:04:05.000Z')
    const url = new URL(buildXfyunAuthUrl('wss://iat-api.xfyun.cn/v2/iat', 'api-key', 'api-secret', date))
    expect(url.host).toBe('iat-api.xfyun.cn')
    expect(url.searchParams.get('date')).toBe(date.toUTCString())
    expect(url.searchParams.get('host')).toBe('iat-api.xfyun.cn')
    const header = Buffer.from(url.searchParams.get('authorization')!, 'base64').toString('utf8')
    expect(header).toContain('api_key="api-key"')
    expect(header).toContain('algorithm="hmac-sha256"')
    expect(header).toContain('headers="host date request-line"')
    expect(header).toMatch(/signature="[A-Za-z0-9+/=]+"/)
  })

  it('非 wss 地址拒绝签名', () => {
    expect(() => buildXfyunAuthUrl('https://iat-api.xfyun.cn/v2/iat', 'k', 's')).toThrow(/wss/)
  })

  it('frameText 从 wpgs 帧提取句子文字', () => {
    expect(frameText({ ws: [{ cw: [{ w: '今天' }] }, { cw: [{ w: '开会' }] }] })).toBe('今天开会')
    expect(frameText(undefined)).toBe('')
  })
})

describe('会议共享工具', () => {
  it('音频协议 URL 校验会议编号', () => {
    expect(meetingAudioUrl(12)).toBe('aimate-meeting://audio/12')
    expect(() => meetingAudioUrl(0)).toThrow(/编号/)
    expect(() => meetingAudioUrl(Number.NaN)).toThrow(/编号/)
  })

  it('状态与发言人配色稳定', () => {
    expect(meetingStatusLabel('asr_running')).toContain('转写')
    expect(meetingStatusLabel('completed')).toBe('已完成')
    const first = speakerTone('发言人1')
    expect(first).toBeGreaterThanOrEqual(0)
    expect(first).toBeLessThan(5)
    expect(speakerTone('发言人1')).toBe(first)
  })

  it('纪要可渲染为完整 Markdown', () => {
    const markdown = minutesToMarkdown({
      title: '评审会',
      style: 'formal',
      summary: '摘要',
      viewpoints: '观点',
      decisions: '决议',
      todos: '待办',
      openIssues: '遗留',
      modelName: '百炼 · qwen-plus',
      createTime: '2026-12-04 10:00:00',
    })
    expect(markdown).toContain('# 评审会')
    expect(markdown).toContain('正式版')
    expect(markdown).toContain('百炼 · qwen-plus')
    expect(markdown).toContain('## 四、待办清单')
  })
})
