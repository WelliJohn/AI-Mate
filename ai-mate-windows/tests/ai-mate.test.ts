import { describe, expect, it, vi } from 'vitest'
import { assertAiMateGatewayProvider, assertAiMateSession, fetchAiMateModels, loginAiMateAccount, normalizeAiMateUrls } from '../src/main/services/ai-mate'
import { AI_MATE_PROVIDER_NAME, selectGatewayModel } from '../src/shared/providers'
import type { AiMateModel, AppSettings, ProviderSettings } from '../src/shared/types'

const models: AiMateModel[] = [
  { modelId: 4, modelName: 'qwen-plus', displayName: '通义千问 Plus', provider: 'dashscope', freeFlag: 0, inputPrice: 2, outputPrice: 6, maxTokens: 4096, visionFlag: 0, status: 0 },
  { modelId: 2, modelName: 'aimate-demo-free', displayName: '本地演示 · 免费', provider: 'local', freeFlag: 1, inputPrice: 0, outputPrice: 0, maxTokens: 2048, visionFlag: 0, status: 0 },
]

function provider(): ProviderSettings {
  return { name: '阿里云百炼', baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', hasApiKey: false, temperature: 0.3, maxTokens: 4096 }
}

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function cloudFetcher(createdKey = 'sk-amate-test-secret') {
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input)
    if (url.endsWith('/login')) {
      expect(JSON.parse(String(init?.body))).toEqual({ username: 'alice', password: 'secret' })
      return response({ code: 200, data: { token: 'jwt-test' } })
    }
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer jwt-test' })
    if (url.endsWith('/getInfo')) return response({ code: 200, data: { user: { nickName: '爱丽丝' } } })
    if (url.endsWith('/model/list')) return response({ code: 200, data: models })
    if (url.endsWith('/apikey')) return response({ code: 200, data: { id: 42, apiKey: createdKey } })
    throw new Error(`unexpected request ${url}`)
  })
}

describe('AI-Mate URL normalization', () => {
  it('supports direct backend, Nginx and custom API paths', () => {
    expect(normalizeAiMateUrls('localhost:8080')).toEqual({ apiBase: 'http://localhost:8080', gatewayBase: 'http://localhost:8080/v1' })
    expect(normalizeAiMateUrls('http://localhost:8081')).toEqual({ apiBase: 'http://localhost:8081/api', gatewayBase: 'http://localhost:8081/api/v1' })
    expect(normalizeAiMateUrls('http://localhost:8081/api/')).toEqual({ apiBase: 'http://localhost:8081/api', gatewayBase: 'http://localhost:8081/api/v1' })
    expect(normalizeAiMateUrls('https://example.com/custom/v1').gatewayBase).toBe('https://example.com/custom/v1')
  })

  it('rejects embedded credentials and unsupported protocols', () => {
    expect(() => normalizeAiMateUrls('https://user:pass@example.com')).toThrow('不能包含账号密码')
    expect(() => normalizeAiMateUrls('ftp://example.com')).toThrow('仅支持 HTTP/HTTPS')
  })
})

describe('AI-Mate account login and model provisioning', () => {
  it('logs in, creates a key and preserves the current Bailian model when available', async () => {
    const fetcher = cloudFetcher()
    const result = await loginAiMateAccount({ serverUrl: 'http://localhost:8080', username: 'alice', password: 'secret' }, provider(), { serverUrl: '', username: '' }, fetcher)
    expect(result.provider).toMatchObject({ name: AI_MATE_PROVIDER_NAME, baseURL: 'http://localhost:8080/v1', model: 'qwen-plus', hasApiKey: true, apiKeyEncrypted: undefined })
    expect(result.cloud).toMatchObject({ username: 'alice', nickName: '爱丽丝', apiKeyId: 42 })
    expect(result.apiKey).toBe('sk-amate-test-secret')
    expect(result.models).toHaveLength(2)
    expect(fetcher).toHaveBeenCalledTimes(4)
  })

  it('uses the built-in server address when the login input omits it', async () => {
    const fetcher = cloudFetcher()
    const result = await loginAiMateAccount({ username: 'alice', password: 'secret' }, provider(), { serverUrl: '', username: '' }, fetcher)

    expect(result.cloud.serverUrl).toBe('http://localhost:8080')
    expect(result.provider.baseURL).toBe('http://localhost:8080/v1')
  })

  it('reuses the existing encrypted key for the same account and gateway', async () => {
    const fetcher = cloudFetcher()
    const current: ProviderSettings = { ...provider(), name: 'AI-Mate 云端', baseURL: 'http://localhost:8080/v1', hasApiKey: true, apiKeyEncrypted: 'encrypted-old-key' }
    const result = await loginAiMateAccount({ serverUrl: 'localhost:8080', username: 'alice', password: 'secret' }, current, { serverUrl: 'http://localhost:8080', username: 'alice', apiKeyId: 42 }, fetcher)
    expect(result.apiKey).toBeUndefined()
    expect(result.provider.apiKeyEncrypted).toBe('encrypted-old-key')
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/apikey'))).toBe(false)
  })

  it('selects a free model when the current direct model is unavailable', async () => {
    const fetcher = cloudFetcher()
    const current = { ...provider(), model: 'qwen-max' }
    const result = await loginAiMateAccount({ serverUrl: 'localhost:8080', username: 'alice', password: 'secret' }, current, { serverUrl: '', username: '' }, fetcher)
    expect(result.provider.model).toBe('aimate-demo-free')
  })

  it('surfaces business authentication failures', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => response({ code: 401, msg: '用户名或密码错误' }))
    await expect(loginAiMateAccount({ serverUrl: 'localhost:8080', username: 'alice', password: 'secret' }, provider(), { serverUrl: '', username: '' }, fetcher)).rejects.toThrow('用户名或密码错误')
  })
})

describe('gateway-only model access', () => {
  it('keeps a valid selection and falls back from missing or offline models', () => {
    expect(selectGatewayModel(models, 'qwen-plus')?.modelName).toBe('qwen-plus')
    expect(selectGatewayModel(models, 'missing')?.modelName).toBe('aimate-demo-free')
    expect(selectGatewayModel(models.map((model) => model.modelName === 'aimate-demo-free' ? { ...model, status: 1 } : model), 'missing')?.modelName).toBe('qwen-plus')
    expect(selectGatewayModel([])).toBeUndefined()
  })

  it('rejects direct vendor URLs even when they use a gateway-like name', () => {
    expect(() => assertAiMateGatewayProvider(provider(), { serverUrl: 'http://localhost:8080', username: 'alice' })).toThrow('必须经过 AI-Mate 网关')
    expect(() => assertAiMateGatewayProvider({ ...provider(), name: AI_MATE_PROVIDER_NAME, baseURL: 'http://localhost:11434/v1' }, { serverUrl: 'http://localhost:8080', username: 'alice' })).toThrow('必须经过 AI-Mate 网关')
  })

  it('requires an authenticated session, gateway credentials and a selected model', () => {
    const settings = {
      provider: { ...provider(), name: AI_MATE_PROVIDER_NAME, baseURL: 'http://localhost:8080/v1', hasApiKey: true, apiKeyEncrypted: 'encrypted-key' },
      cloud: { serverUrl: 'http://localhost:8080', username: 'alice', tokenEncrypted: 'encrypted-token', loggedInAt: Date.now() },
    } as AppSettings
    expect(() => assertAiMateSession(settings)).not.toThrow()
    expect(() => assertAiMateSession({ ...settings, cloud: { ...settings.cloud, loggedInAt: undefined } })).toThrow('请先登录')
    expect(() => assertAiMateSession({ ...settings, provider: { ...settings.provider, model: '' } })).toThrow('选择一个可用')
  })
})

describe('AI-Mate model synchronization', () => {
  it('uses the JWT only in the main-process request', async () => {
    const fetcher = cloudFetcher()
    const result = await fetchAiMateModels('localhost:8080', 'jwt-test', fetcher)
    expect(result.map((item) => item.modelName)).toEqual(['qwen-plus', 'aimate-demo-free'])
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
