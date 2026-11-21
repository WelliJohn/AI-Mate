/**
 * 本地向量生成。
 *
 * 提供两种实现：
 * - {@link HashEmbedding}：确定性特征哈希向量，零下载、零外部依赖，离线可用；
 *   使用带符号的特征哈希降低碰撞偏差，融合中文单字/二元词组与拉丁词元，L2 归一化。
 * - {@link OllamaEmbedding}：调用本地 Ollama 的 OpenAI 兼容 /v1/embeddings（失败回退原生
 *   /api/embeddings），返回真实语义向量。
 *
 * 同一知识库集合必须使用同一种 embedding（维度一致），向量库会记录 dim 并在维度变化时
 * 要求重建索引，避免哈希向量与语义向量混算余弦。
 */
import { HASH_EMBED_DIM, type OllamaConfig } from './types'

/** 稳定的 32 位 FNV-1a 哈希（无符号）。 */
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    // 32 位 FNV prime，使用 Math.imul 保持整数语义。
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** 从一段文本抽取特征：英文/数字词元 + 中文单字 + 中文相邻二元组。 */
export function extractFeatures(text: string): string[] {
  const normalized = text.toLowerCase()
  const features: string[] = []
  const latinWords = normalized.match(/[a-z0-9][a-z0-9_.+-]*/g) || []
  for (const word of latinWords) features.push(`w:${word}`)
  const cjkChars: string[] = []
  for (const ch of normalized) {
    if (/[\u4e00-\u9fa5]/.test(ch)) cjkChars.push(ch)
  }
  for (const ch of cjkChars) features.push(`c:${ch}`)
  for (let i = 0; i < cjkChars.length - 1; i += 1) {
    features.push(`b:${cjkChars[i]}${cjkChars[i + 1]}`)
  }
  return features
}

export interface EmbeddingProvider {
  /** 提供商标识，写入向量库元数据用于维度/模型一致性校验。 */
  readonly id: string
  readonly dim: number
  embed(text: string): Promise<number[]>
  embedBatch(texts: string[]): Promise<number[][]>
}

/** 零下载确定性哈希向量实现。 */
export class HashEmbedding implements EmbeddingProvider {
  readonly id = 'hash-fnv1a-v1'
  readonly dim = HASH_EMBED_DIM

  async embed(text: string): Promise<number[]> {
    return this.embedSync(text)
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    return texts.map((t) => this.embedSync(t))
  }

  embedSync(text: string): number[] {
    const vector = new Array<number>(this.dim).fill(0)
    const features = extractFeatures(text)
    // 对极短文本做自我补全，避免零向量。
    if (!features.length) features.push('w:_empty')
    for (const feature of features) {
      const bucket = fnv1a(feature) % this.dim
      // 用独立哈希决定符号，抵消碰撞造成的系统性偏差。
      const sign = fnv1a(`${feature}#sign`) & 1 ? 1 : -1
      vector[bucket] += sign
    }
    return l2Normalize(vector)
  }
}

export function l2Normalize(vector: number[]): number[] {
  let norm = 0
  for (const value of vector) norm += value * value
  norm = Math.sqrt(norm)
  if (norm === 0) return vector
  return vector.map((value) => value / norm)
}

/** 本地 Ollama 语义向量实现。 */
export class OllamaEmbedding implements EmbeddingProvider {
  readonly id: string
  readonly dim: number
  private readonly baseUrl: string
  private readonly model: string
  private readonly timeoutMs: number
  private readonly fetchImpl: typeof fetch

  constructor(config: Pick<OllamaConfig, 'baseUrl' | 'embedModel' | 'timeoutMs'>, dim: number, fetchImpl: typeof fetch = fetch) {
    if (!config.embedModel) throw new Error('Ollama 向量模型未配置')
    this.baseUrl = config.baseUrl.replace(/\/+$/, '')
    this.model = config.embedModel
    this.timeoutMs = config.timeoutMs
    this.dim = dim
    this.fetchImpl = fetchImpl
    this.id = `ollama:${this.model}`
  }

  async embed(text: string): Promise<number[]> {
    const [vector] = await this.embedBatch([text])
    return vector
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      // 优先 OpenAI 兼容接口。
      const response = await this.fetchImpl(`${this.baseUrl}/v1/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: this.model, input: texts }),
        signal: controller.signal,
      })
      if (response.ok) {
        const payload = await response.json() as { data?: Array<{ embedding: number[] }> }
        const vectors = (payload.data || []).map((item) => l2Normalize(item.embedding))
        if (vectors.length === texts.length) return vectors
      }
      return this.embedBatchNative(texts)
    } catch (error) {
      if ((error as Error).name === 'AbortError') throw new Error('本地向量模型调用超时')
      return this.embedBatchNative(texts)
    } finally {
      clearTimeout(timer)
    }
  }

  /** Ollama 原生 /api/embeddings（单条），作为兼容回退。 */
  private async embedBatchNative(texts: string[]): Promise<number[][]> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      const results: number[][] = []
      for (const text of texts) {
        const response = await this.fetchImpl(`${this.baseUrl}/api/embeddings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: this.model, prompt: text }),
          signal: controller.signal,
        })
        if (!response.ok) throw new Error(`Ollama 原生向量接口返回 ${response.status}`)
        const payload = await response.json() as { embedding: number[] }
        results.push(l2Normalize(payload.embedding))
      }
      return results
    } finally {
      clearTimeout(timer)
    }
  }
}

/**
 * 选择 embedding 提供者：Ollama 可达且配置了 embedModel 时用语义向量，否则回退哈希向量。
 * 返回结果带 degraded 标记，供 RAG 结果与健康面板提示当前检索质量。
 */
export async function resolveEmbedding(
  config: OllamaConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<{ provider: EmbeddingProvider; degraded: boolean; dim: number }> {
  if (config.embedModel) {
    try {
      const probe = new HashEmbedding()
      const probeVector = await probe.embed('维度探测')
      const candidate = new OllamaEmbedding(config, probeVector.length, fetchImpl)
      const sample = await candidate.embed('维度探测')
      return { provider: candidate, degraded: false, dim: sample.length }
    } catch {
      // 落到哈希向量
    }
  }
  const fallback = new HashEmbedding()
  return { provider: fallback, degraded: true, dim: fallback.dim }
}
