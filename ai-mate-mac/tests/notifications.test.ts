/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { assertNotificationVerified, testWebhookConnection } from '../src/main/services/notifications'
import type { AppSettings } from '../src/shared/types'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('notification verification gate', () => {
  it('requires a tested saved configuration for every channel', () => {
    const settings = {
      email: { testedAt: undefined },
      dingtalk: { hasWebhook: false, hasSecret: false },
      feishu: { hasWebhook: false, hasSecret: false },
    } as AppSettings
    expect(() => assertNotificationVerified(settings, 'email')).toThrow('邮箱连接测试')
    expect(() => assertNotificationVerified(settings, 'dingtalk')).toThrow('钉钉连接测试')
    expect(() => assertNotificationVerified(settings, 'feishu')).toThrow('飞书连接测试')
    settings.email.testedAt = Date.now()
    settings.dingtalk = { hasWebhook: true, webhookEncrypted: 'encrypted', hasSecret: false, testedAt: Date.now() }
    settings.feishu = { hasWebhook: true, webhookEncrypted: 'encrypted', hasSecret: false, testedAt: Date.now() }
    expect(() => assertNotificationVerified(settings, 'email')).not.toThrow()
    expect(() => assertNotificationVerified(settings, 'dingtalk')).not.toThrow()
    expect(() => assertNotificationVerified(settings, 'feishu')).not.toThrow()
  })
})

describe('webhook protocol and failures', () => {
  it('sends a signed DingTalk markdown message with a clickable link', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ errcode: 0, errmsg: 'ok' }), { status: 200 }))
    vi.stubGlobal('fetch', fetcher)
    const result = await testWebhookConnection('dingtalk', 'https://oapi.dingtalk.com/robot/send?access_token=test-token', 'test-secret')
    expect(result.success).toBe(true)
    const url = new URL(fetcher.mock.calls[0][0])
    expect(url.hostname).toBe('oapi.dingtalk.com')
    expect(url.searchParams.get('timestamp')).toBeTruthy()
    expect(url.searchParams.get('sign')).toBeTruthy()
    const body = JSON.parse(fetcher.mock.calls[0][1].body)
    expect(body.msgtype).toBe('markdown')
    expect(body.markdown.title).toContain('通知测试')
    // 钉钉标准 md 链接可点击
    expect(body.markdown.text).toContain('[AI Mate 官网](https://www.skillhub.cn)')
  })

  it('sends a signed Feishu interactive card whose lark_md link is clickable', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: 0, msg: 'success' }), { status: 200 }))
    vi.stubGlobal('fetch', fetcher)
    const result = await testWebhookConnection('feishu', 'https://open.feishu.cn/open-apis/bot/v2/hook/test-token', 'test-secret')
    expect(result.success).toBe(true)
    const body = JSON.parse(fetcher.mock.calls[0][1].body)
    expect(body.timestamp).toBeTruthy()
    expect(body.sign).toBeTruthy()
    expect(body.msg_type).toBe('interactive')
    expect(body.card.header.title.content).toContain('通知测试')
    const larkMd = body.card.elements[0].text
    expect(larkMd.tag).toBe('lark_md')
    // 飞书可点击链接形态
    expect(larkMd.content).toContain('<a href="https://www.skillhub.cn">AI Mate 官网</a>')
  })

  it('does not mark provider errors or invalid hosts as connected', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ errcode: 310000, errmsg: 'invalid token' }), { status: 200 }))
    vi.stubGlobal('fetch', fetcher)
    const failed = await testWebhookConnection('dingtalk', 'https://oapi.dingtalk.com/robot/send?access_token=invalid', '')
    expect(failed.success).toBe(false)
    expect(failed.message).toContain('invalid token')
    const invalid = await testWebhookConnection('feishu', 'https://example.com/open-apis/bot/v2/hook/test', '')
    expect(invalid.success).toBe(false)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
