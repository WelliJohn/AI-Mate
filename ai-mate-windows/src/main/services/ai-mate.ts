import type {
  AccountOverview, AiMateCloudSettings, AiMateLoginInput, AiMateModel, AiMateRegisterInput, AiMateUser,
  AppSettings, CreditAccount, CreditPackage, ProviderSettings, ShopOrder,
  ShopProductsResult, TrialApplication, TrialApplicationInput,
} from '../../shared/types'
import { AI_MATE_PROVIDER_NAME, AI_MATE_SERVER_URL, selectGatewayModel } from '../../shared/providers'

interface AjaxResult<T> {
  code: number
  msg?: string
  data: T
}

export interface AiMateUrls {
  apiBase: string
  gatewayBase: string
}

export interface AiMateAccountLoginResult {
  provider: ProviderSettings
  cloud: AiMateCloudSettings
  models: AiMateModel[]
  token: string
  newUser?: boolean
  giftCredits?: number
  /** Present only when a new key was provisioned. Never return this over IPC. */
  apiKey?: string
}

export class AiMateApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = 'AiMateApiError'
  }
}

export function normalizeAiMateUrls(input: string): AiMateUrls {
  const value = input.trim().replace(/\/+$/, '')
  if (!value) throw new AiMateApiError('请填写 AI-Mate 服务端地址')
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) && !/^https?:\/\//i.test(value)) {
    throw new AiMateApiError('服务端地址仅支持 HTTP/HTTPS')
  }
  const withScheme = /^https?:\/\//i.test(value) ? value : `http://${value}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    throw new AiMateApiError('服务端地址无效，请填写例如 http://localhost:8080')
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new AiMateApiError('服务端地址仅支持 HTTP/HTTPS，且不能包含账号密码')
  }
  let base = `${url.origin}${url.pathname}`.replace(/\/+$/, '')
  base = base.replace(/\/chat\/completions$/, '').replace(/\/v1$/, '')
  const apiBase = base.endsWith('/api') ? base : url.port === '8081' && !url.pathname.replace(/\/$/, '') ? `${base}/api` : base
  return { apiBase, gatewayBase: `${apiBase}/v1` }
}

export function assertAiMateGatewayProvider(provider: ProviderSettings, cloud: AiMateCloudSettings): void {
  const expected = normalizeAiMateUrls(cloud.serverUrl).gatewayBase
  const actual = provider.baseURL.trim().replace(/\/+$/, '')
  if (![AI_MATE_PROVIDER_NAME, 'AI-Mate 云端'].includes(provider.name) || actual !== expected) {
    throw new AiMateApiError('所有模型请求必须经过 AI-Mate 网关，请重新登录并选择服务端模型')
  }
}

export function assertAiMateSession(settings: AppSettings, requireModel = true): void {
  if (!settings.cloud.loggedInAt || !settings.cloud.tokenEncrypted) {
    throw new AiMateApiError('请先登录 AI-Mate，再开始办公', 401)
  }
  assertAiMateGatewayProvider(settings.provider, settings.cloud)
  if (!settings.provider.apiKeyEncrypted || (requireModel && !settings.provider.model)) {
    throw new AiMateApiError('请登录并选择一个可用的服务端模型', 400)
  }
}

async function requestJson<T>(apiBase: string, path: string, fetcher: typeof fetch, options: { token?: string; method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (options.signal?.aborted) throw new AiMateApiError('微信登录已取消')
  options.signal?.addEventListener('abort', abort, { once: true })
  const timeout = setTimeout(() => controller.abort(), 20000)
  try {
    const response = await fetcher(`${apiBase}${path}`, {
      method: options.method || (options.body === undefined ? 'GET' : 'POST'),
      headers: {
        Accept: 'application/json',
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    })
    const text = await response.text()
    let payload: (AjaxResult<T> & { error?: { message?: string } }) | null = null
    try {
      payload = text ? JSON.parse(text) as AjaxResult<T> & { error?: { message?: string } } : null
    } catch {
      // Handled below as a protocol error without echoing response contents.
    }
    if (!response.ok || !payload || payload.code !== 200) {
      const message = payload?.msg || payload?.error?.message || `服务端返回 HTTP ${response.status}`
      throw new AiMateApiError(message, response.status)
    }
    return payload.data
  } catch (error) {
    if (error instanceof AiMateApiError) throw error
    if (error instanceof Error && error.name === 'AbortError') {
      if (options.signal?.aborted) throw new AiMateApiError('微信登录已取消')
      throw new AiMateApiError('连接服务端超时，请检查地址和服务状态')
    }
    throw new AiMateApiError('无法连接 AI-Mate 服务端，请检查地址、网络和服务状态')
  } finally {
    clearTimeout(timeout)
    options.signal?.removeEventListener('abort', abort)
  }
}

export async function fetchAiMateModels(serverUrl: string, token: string, fetcher: typeof fetch = fetch): Promise<AiMateModel[]> {
  if (!token) throw new AiMateApiError('云端登录已失效，请重新登录', 401)
  const { apiBase } = normalizeAiMateUrls(serverUrl)
  return requestJson<AiMateModel[]>(apiBase, '/model/list', fetcher, { token })
}

export async function logoutAiMateAccount(serverUrl: string, token: string, fetcher: typeof fetch = fetch): Promise<void> {
  const { apiBase } = normalizeAiMateUrls(serverUrl)
  await requestJson<unknown>(apiBase, '/logout', fetcher, { token, method: 'POST', body: {} })
}

export async function fetchAccountOverview(serverUrl: string, token: string, fetcher: typeof fetch = fetch): Promise<AccountOverview> {
  if (!token) throw new AiMateApiError('云端登录已失效，请重新登录', 401)
  const { apiBase } = normalizeAiMateUrls(serverUrl)
  const [info, credit, packages, shop, orders, trial] = await Promise.all([
    requestJson<{ user: AiMateUser }>(apiBase, '/getInfo', fetcher, { token }),
    requestJson<CreditAccount>(apiBase, '/credit/account', fetcher, { token }),
    requestJson<CreditPackage[]>(apiBase, '/credit/package/list', fetcher, { token }),
    requestJson<ShopProductsResult>(apiBase, '/shop/products', fetcher, { token }),
    requestJson<ShopOrder[]>(apiBase, '/shop/orders', fetcher, { token }),
    requestJson<TrialApplication | null>(apiBase, '/trial/application/mine', fetcher, { token }),
  ])
  return { user: info.user, credit, packages, shop, orders, trial: trial || null }
}

export async function createShopOrder(serverUrl: string, token: string, productId: number, requestId: string, fetcher: typeof fetch = fetch): Promise<ShopOrder> {
  if (!Number.isSafeInteger(productId) || productId <= 0) throw new AiMateApiError('商品编号无效')
  if (typeof requestId !== 'string' || requestId.length < 8 || requestId.length > 64) throw new AiMateApiError('购买请求编号无效')
  const { apiBase } = normalizeAiMateUrls(serverUrl)
  return requestJson<ShopOrder>(apiBase, '/shop/orders', fetcher, { token, method: 'POST', body: { productId, requestId } })
}

function checkedOrderNo(orderNo: string): string {
  if (typeof orderNo !== 'string' || !orderNo.trim() || orderNo.trim().length > 40) throw new AiMateApiError('订单编号无效')
  return orderNo.trim()
}

export async function demoPayShopOrder(serverUrl: string, token: string, orderNo: string, fetcher: typeof fetch = fetch): Promise<ShopOrder> {
  const { apiBase } = normalizeAiMateUrls(serverUrl)
  return requestJson<ShopOrder>(apiBase, `/shop/orders/${encodeURIComponent(checkedOrderNo(orderNo))}/demo-pay`, fetcher, { token, method: 'POST', body: {} })
}

export async function cancelShopOrder(serverUrl: string, token: string, orderNo: string, fetcher: typeof fetch = fetch): Promise<ShopOrder> {
  const { apiBase } = normalizeAiMateUrls(serverUrl)
  return requestJson<ShopOrder>(apiBase, `/shop/orders/${encodeURIComponent(checkedOrderNo(orderNo))}/cancel`, fetcher, { token, method: 'POST', body: {} })
}

export function validateTrialApplicationInput(input: TrialApplicationInput): TrialApplicationInput {
  if (!input || typeof input !== 'object') throw new AiMateApiError('试用申请信息无效')
  const value = {
    companyName: typeof input.companyName === 'string' ? input.companyName.trim() : '',
    contactName: typeof input.contactName === 'string' ? input.contactName.trim() : '',
    phone: typeof input.phone === 'string' ? input.phone.trim() : '',
    email: typeof input.email === 'string' ? input.email.trim() : '',
    useCase: typeof input.useCase === 'string' ? input.useCase.trim() : '',
  }
  if (!value.companyName || !value.contactName || !value.phone) throw new AiMateApiError('请填写公司、联系人和电话')
  if (value.companyName.length > 100 || value.contactName.length > 50 || value.phone.length > 20 || value.email.length > 100 || value.useCase.length > 1000) {
    throw new AiMateApiError('试用申请内容长度超出限制')
  }
  if (!/^\+?\d{5,20}$/.test(value.phone.replace(/[\s-]/g, ''))) throw new AiMateApiError('请输入有效的联系电话')
  if (value.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email)) throw new AiMateApiError('请输入有效的邮箱地址')
  return value
}

export async function applyForTrial(serverUrl: string, token: string, input: TrialApplicationInput, fetcher: typeof fetch = fetch): Promise<TrialApplication> {
  const { apiBase } = normalizeAiMateUrls(serverUrl)
  return requestJson<TrialApplication>(apiBase, '/trial/application', fetcher, { token, method: 'POST', body: validateTrialApplicationInput(input) })
}

export async function loginAiMateAccount(
  input: AiMateLoginInput,
  currentProvider: ProviderSettings,
  currentCloud: AiMateCloudSettings,
  fetcher: typeof fetch = fetch,
): Promise<AiMateAccountLoginResult> {
  const username = input.username.trim()
  if (!username || !input.password) throw new AiMateApiError('请输入服务端账号和密码')
  if (username.length > 30 || input.password.length > 128) throw new AiMateApiError('账号或密码长度超出限制')
  const urls = normalizeAiMateUrls(input.serverUrl || AI_MATE_SERVER_URL)
  const login = await requestJson<{ token: string }>(urls.apiBase, '/login', fetcher, {
    method: 'POST', body: { username, password: input.password },
  })
  if (!login.token) throw new AiMateApiError('服务端未返回登录令牌', 401)
  return completeAiMateLogin(urls.apiBase, login.token, currentProvider, currentCloud, fetcher, { fallbackUsername: username })
}

export async function registerAiMateAccount(
  input: AiMateRegisterInput,
  currentProvider: ProviderSettings,
  currentCloud: AiMateCloudSettings,
  fetcher: typeof fetch = fetch,
): Promise<AiMateAccountLoginResult> {
  const username = input.username.trim()
  const nickName = input.nickName?.trim() || username
  if (username.length < 3 || username.length > 30) throw new AiMateApiError('账号长度须为 3 到 30 个字符')
  if (input.password.length < 6 || input.password.length > 40) throw new AiMateApiError('密码长度须为 6 到 40 个字符')
  if (nickName.length > 30) throw new AiMateApiError('昵称不能超过 30 个字符')
  const { apiBase } = normalizeAiMateUrls(input.serverUrl || AI_MATE_SERVER_URL)
  const registration = await requestJson<{ userId: number; giftCredits?: number }>(apiBase, '/register', fetcher, {
    method: 'POST', body: { username, password: input.password, nickName },
  })
  if (!Number.isSafeInteger(registration.userId) || registration.userId <= 0) {
    throw new AiMateApiError('服务端未返回有效的注册用户')
  }
  const result = await loginAiMateAccount({ serverUrl: apiBase, username, password: input.password }, currentProvider, currentCloud, fetcher)
  let giftCredits = registration.giftCredits
  if (typeof giftCredits !== 'number') {
    const account = await requestJson<CreditAccount>(apiBase, '/credit/account', fetcher, { token: result.token })
    giftCredits = account.totalGranted
  }
  return { ...result, newUser: true, giftCredits }
}

interface CompleteLoginOptions {
  fallbackUsername?: string
  newUser?: boolean
  giftCredits?: number
}

async function completeAiMateLogin(
  serverUrl: string,
  token: string,
  currentProvider: ProviderSettings,
  currentCloud: AiMateCloudSettings,
  fetcher: typeof fetch,
  options: CompleteLoginOptions = {},
): Promise<AiMateAccountLoginResult> {
  const urls = normalizeAiMateUrls(serverUrl)
  const [info, models] = await Promise.all([
    requestJson<{ user: { userName?: string; nickName?: string } }>(urls.apiBase, '/getInfo', fetcher, { token }),
    requestJson<AiMateModel[]>(urls.apiBase, '/model/list', fetcher, { token }),
  ])
  const username = info.user?.userName?.trim() || options.fallbackUsername || ''
  if (!username) throw new AiMateApiError('服务端未返回登录账号', 401)
  const available = models.filter((model) => model.status === 0)

  const sameGateway = currentProvider.baseURL.replace(/\/$/, '') === urls.gatewayBase
  const selected = selectGatewayModel(available, currentProvider.model)
  const canReuseKey = sameGateway && currentCloud.username === username
    && currentProvider.hasApiKey && Boolean(currentProvider.apiKeyEncrypted)

  let apiKey: string | undefined
  let apiKeyId = currentCloud.apiKeyId
  if (!canReuseKey) {
    const created = await requestJson<{ id: number; apiKey: string }>(urls.apiBase, '/apikey', fetcher, {
      token, method: 'POST', body: { keyName: 'AI Mate Windows' },
    })
    if (!created.apiKey) throw new AiMateApiError('服务端创建 API Key 失败')
    apiKey = created.apiKey
    apiKeyId = created.id
  }

  return {
    provider: {
      ...currentProvider,
      name: AI_MATE_PROVIDER_NAME,
      baseURL: urls.gatewayBase,
      model: selected?.modelName || '',
      maxTokens: selected?.maxTokens || currentProvider.maxTokens,
      hasApiKey: true,
      // The IPC handler replaces this with the newly encrypted key or keeps the old one.
      apiKeyEncrypted: canReuseKey ? currentProvider.apiKeyEncrypted : undefined,
    },
    cloud: {
      serverUrl: urls.apiBase,
      username,
      nickName: info.user?.nickName || username,
      apiKeyId,
      loggedInAt: Date.now(),
      models: available,
    },
    models: available,
    token,
    newUser: options.newUser,
    giftCredits: options.giftCredits,
    apiKey,
  }
}

interface WechatLoginStart {
  sessionId: string
  authorizeUrl: string
  expiresIn: number
}

interface WechatLoginPoll {
  status: 'pending' | 'success' | 'failed' | 'expired'
  token?: string
  newUser?: boolean
  giftCredits?: number
  message?: string
}

export interface WechatLoginOptions {
  serverUrl?: string
  fetcher?: typeof fetch
  openAuthorization: (url: string) => Promise<void>
  signal?: AbortSignal
  pollIntervalMs?: number
}

function throwIfWechatCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new AiMateApiError('微信登录已取消')
}

function waitForWechatPoll(milliseconds: number, signal?: AbortSignal): Promise<void> {
  throwIfWechatCancelled(signal)
  if (milliseconds <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', abort)
    }
    const timeout = setTimeout(() => { cleanup(); resolve() }, milliseconds)
    const abort = () => { cleanup(); reject(new AiMateApiError('微信登录已取消')) }
    signal?.addEventListener('abort', abort, { once: true })
  })
}

export async function loginAiMateWithWechat(
  currentProvider: ProviderSettings,
  currentCloud: AiMateCloudSettings,
  options: WechatLoginOptions,
): Promise<AiMateAccountLoginResult> {
  const fetcher = options.fetcher || fetch
  const { apiBase } = normalizeAiMateUrls(options.serverUrl || AI_MATE_SERVER_URL)
  throwIfWechatCancelled(options.signal)
  const start = await requestJson<WechatLoginStart>(apiBase, '/auth/wechat/sessions', fetcher, {
    method: 'POST', body: {}, signal: options.signal,
  })
  if (typeof start.sessionId !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(start.sessionId)) {
    throw new AiMateApiError('服务端返回的微信登录会话无效')
  }
  let authorization: URL
  try {
    authorization = new URL(start.authorizeUrl)
  } catch {
    throw new AiMateApiError('服务端返回的微信授权地址无效')
  }
  if (authorization.protocol !== 'https:' || authorization.hostname !== 'open.weixin.qq.com'
    || authorization.pathname !== '/connect/qrconnect') {
    throw new AiMateApiError('微信授权地址不安全，已停止登录')
  }
  await options.openAuthorization(authorization.toString())

  const configuredExpiry = Number.isFinite(start.expiresIn) ? start.expiresIn : 300
  const expiresIn = Math.min(600, Math.max(5, configuredExpiry))
  const deadline = Date.now() + expiresIn * 1000
  const pollInterval = Math.max(0, options.pollIntervalMs ?? 2000)
  while (Date.now() < deadline) {
    throwIfWechatCancelled(options.signal)
    const result = await requestJson<WechatLoginPoll>(apiBase, `/auth/wechat/sessions/${encodeURIComponent(start.sessionId)}`, fetcher, { signal: options.signal })
    if (result.status === 'success') {
      if (!result.token) throw new AiMateApiError('服务端未返回微信登录令牌', 401)
      return completeAiMateLogin(apiBase, result.token, currentProvider, currentCloud, fetcher, {
        newUser: result.newUser === true,
        giftCredits: typeof result.giftCredits === 'number' ? result.giftCredits : undefined,
      })
    }
    if (result.status === 'failed' || result.status === 'expired') {
      throw new AiMateApiError(result.message || '微信授权已失效，请重新扫码')
    }
    await waitForWechatPoll(pollInterval, options.signal)
  }
  throw new AiMateApiError('微信扫码已过期，请重新发起登录')
}
