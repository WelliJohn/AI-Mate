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
  it('sends a signed DingTalk test message', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ errcode: 0, errmsg: 'ok' }), { status: 200 }))
    vi.stubGlobal('fetch', fetcher)
    const result = await testWebhookConnection('dingtalk', 'https://oapi.dingtalk.com/robot/send?access_token=test-token', 'test-secret')
    expect(result.success).toBe(true)
    const url = new URL(fetcher.mock.calls[0][0])
    expect(url.hostname).toBe('oapi.dingtalk.com')
    expect(url.searchParams.get('timestamp')).toBeTruthy()
    expect(url.searchParams.get('sign')).toBeTruthy()
    expect(JSON.parse(fetcher.mock.calls[0][1].body).text.content).toContain('通知测试')
  })

  it('sends a signed Feishu test message', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: 0, msg: 'success' }), { status: 200 }))
    vi.stubGlobal('fetch', fetcher)
    const result = await testWebhookConnection('feishu', 'https://open.feishu.cn/open-apis/bot/v2/hook/test-token', 'test-secret')
    expect(result.success).toBe(true)
    const body = JSON.parse(fetcher.mock.calls[0][1].body)
    expect(body.timestamp).toBeTruthy()
    expect(body.sign).toBeTruthy()
    expect(JSON.parse(body.content).text).toContain('通知测试')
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
