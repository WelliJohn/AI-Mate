/**
 * 本地 Ollama 客户端。
 *
 * 仅使用全局 fetch，零额外依赖。负责：
 * - 健康探测与已安装模型清单（用于设置页引导用户 pull 模型）；
 * - 把 OpenAI 兼容的 /v1/chat/completions 请求转发到本地 Ollama；
 * - 规范化 baseUrl，保证 ModelClient 拿到的是带 /v1 的 OpenAI 兼容地址。
 *
 * 注意：实际对话仍复用现有 agent/model.ts 的 ModelClient（支持流式、工具调用、重试），
 * 本类只负责"探测 + 配置产出"，不重复实现聊天协议。
 */
import type { OllamaConfig } from './types'

export interface OllamaModelInfo {
  name: string
  size?: number
  modifiedAt?: string
}

export interface OllamaHealth {
  reachable: boolean
  version?: string
  models: OllamaModelInfo[]
  chatModelInstalled: boolean
  embedModelInstalled: boolean
  error?: string
}

export function normalizeOllamaBase(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  if (!trimmed) return 'http://127.0.0.1:11434'
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`
}

/** 产出给现有 ModelClient 使用的 OpenAI 兼容 baseURL（/v1）。 */
export function toOpenAIBaseUrl(config: Pick<OllamaConfig, 'baseUrl'>): string {
  return `${normalizeOllamaBase(config.baseUrl)}/v1`
}

export class OllamaClient {
  private readonly baseUrl: string
  private readonly timeoutMs: number
  private readonly fetchImpl: typeof fetch

  constructor(config: Pick<OllamaConfig, 'baseUrl' | 'timeoutMs'>, fetchImpl: typeof fetch = fetch) {
    this.baseUrl = normalizeOllamaBase(config.baseUrl)
    this.timeoutMs = config.timeoutMs
    this.fetchImpl = fetchImpl
  }

  private async getJson(path: string): Promise<unknown> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), Math.min(this.timeoutMs, 8000))
    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, { signal: controller.signal })
      if (!response.ok) throw new Error(`Ollama 返回 ${response.status}`)
      return await response.json()
    } finally {
      clearTimeout(timer)
    }
  }

  async health(config: Pick<OllamaConfig, 'chatModel' | 'embedModel'>): Promise<OllamaHealth> {
    try {
      const [versionPayload, tagsPayload] = await Promise.all([
        this.getJson('/api/version'),
        this.getJson('/api/tags'),
      ])
      const version = (versionPayload as { version?: string }).version
      const rawModels = ((tagsPayload as { models?: Array<{ name: string; size?: number; modified_at?: string }> }).models) || []
      const models: OllamaModelInfo[] = rawModels.map((m) => ({
        name: m.name,
        size: m.size,
        modifiedAt: m.modified_at,
      }))
      const names = new Set(models.map((m) => m.name))
      const matchModel = (wanted?: string): boolean => {
        if (!wanted) return false
        return [...names].some((n) => n === wanted || n.startsWith(`${wanted}:`) || wanted.startsWith(n.split(':')[0]))
      }
      return {
        reachable: true,
        version,
        models,
        chatModelInstalled: matchModel(config.chatModel),
        embedModelInstalled: matchModel(config.embedModel),
      }
    } catch (error) {
      return {
        reachable: false,
        models: [],
        chatModelInstalled: false,
        embedModelInstalled: false,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  /** 拉取模型（长任务），通过 onProgress 回传进度百分比；失败抛错。 */
  async pull(model: string, onProgress?: (percent: number) => void): Promise<void> {
    const controller = new AbortController()
    const response = await this.fetchImpl(`${this.baseUrl}/api/pull`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: model, stream: true }),
      signal: controller.signal,
    })
    if (!response.ok || !response.body) throw new Error(`拉取模型失败：HTTP ${response.status}`)
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''
      for (const line of lines) {
        if (!line.trim()) continue
        const payload = JSON.parse(line) as { status?: string; total?: number; completed?: number; error?: string }
        if (payload.error) throw new Error(payload.error)
        if (onProgress && payload.total) onProgress(Math.min(100, Math.round((payload.completed || 0) / payload.total * 100)))
      }
    }
  }
}
