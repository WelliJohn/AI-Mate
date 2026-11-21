/**
 * 本地 RAG 服务：把嵌入式向量库、embedding 选择与 Prompt 组装串起来。
 *
 * 安全契约（与服务端知识库一致的最小化原则）：
 * - 调用方显式传入允许检索的 documentIds 白名单；为空时返回空上下文，绝不退化为全库检索；
 * - 只把命中的父块文本拼进 Prompt，不附带其他文档内容；
 * - 输出带来源编号，便于在 UI 展示引用与标题路径。
 */
import { resolveEmbedding } from './embedding'
import { LocalVectorStore } from './vector-store'
import { DEFAULT_CHUNK_CONFIG, type ChunkConfig } from './chunker'
import type { OllamaConfig, OfflineDocument, RagResult } from './types'

export interface RetrievedContextPrompt {
  prompt: string
  citations: Array<{ index: number; documentId: string; name?: string; headingPath: string[] }>
  degradedEmbedding: boolean
}

export class LocalRagService {
  private store: LocalVectorStore | null = null
  private initializing: Promise<LocalVectorStore> | null = null
  private readonly indexDir: string
  private readonly ollama: OllamaConfig
  private readonly chunkConfig: ChunkConfig
  private readonly fetchImpl: typeof fetch

  constructor(
    indexDir: string,
    ollama: OllamaConfig,
    chunkConfig: ChunkConfig = DEFAULT_CHUNK_CONFIG,
    fetchImpl: typeof fetch = fetch,
  ) {
    this.indexDir = indexDir
    this.ollama = ollama
    this.chunkConfig = chunkConfig
    this.fetchImpl = fetchImpl
  }

  /** 懒加载：首次使用时探测 embedding 并打开/创建本地索引。 */
  async getStore(): Promise<LocalVectorStore> {
    if (this.store) return this.store
    if (this.initializing) return this.initializing
    this.initializing = (async () => {
      const { provider } = await resolveEmbedding(this.ollama, this.fetchImpl)
      this.store = new LocalVectorStore(this.indexDir, provider, this.chunkConfig)
      // 落盘索引与当前 embedding 不兼容（如旧哈希向量、当前可用语义模型）时，用保留的原文重建。
      if (!this.store.isCompatible() && this.store.stats.documents > 0) {
        await this.store.reindex(provider)
      }
      return this.store
    })()
    return this.initializing
  }

  async ingest(input: { name: string; text: string; tags?: string[] }): Promise<OfflineDocument> {
    const store = await this.getStore()
    return store.addDocument(input)
  }

  async remove(documentId: string): Promise<boolean> {
    const store = await this.getStore()
    return store.removeDocument(documentId)
  }

  async list(): Promise<OfflineDocument[]> {
    const store = await this.getStore()
    return store.listDocuments()
  }

  async stats(): Promise<{ documents: number; chunks: number; embeddingId: string }> {
    const store = await this.getStore()
    return store.stats
  }

  /** 白名单检索；documentIds 为空数组时直接返回空结果（安全默认）。 */
  async retrieve(query: string, documentIds: string[], topK = 6): Promise<RagResult> {
    if (!Array.isArray(documentIds) || documentIds.length === 0) {
      return { query, hits: [], contexts: [], timings: { embedMs: 0, searchMs: 0, totalMs: 0 }, degradedEmbedding: true }
    }
    const store = await this.getStore()
    return store.search(query, { topK, documentIds })
  }

  /** 把检索结果组装成可直接拼到用户问题前的上下文 Prompt。 */
  buildContextPrompt(result: RagResult, names: Map<string, string>): RetrievedContextPrompt {
    if (!result.contexts.length) {
      return { prompt: '', citations: [], degradedEmbedding: result.degradedEmbedding }
    }
    const citations = result.contexts.map((ctx, index) => ({
      index: index + 1,
      documentId: ctx.documentId,
      name: names.get(ctx.documentId),
      headingPath: ctx.headingPath,
    }))
    const blocks = result.contexts.map((ctx, index) => {
      const title = names.get(ctx.documentId) || '本地文档'
      const heading = ctx.headingPath.length ? `（${ctx.headingPath.join(' > ')}）` : ''
      return `【来源 ${index + 1}】${title}${heading}\n${ctx.text}`
    })
    const prompt = [
      '请仅依据以下本地知识库片段回答问题。若片段不足以回答，请明确说明"本地知识库中未找到相关内容"，不要编造。',
      '回答中用 [1]、[2] 这样的编号标注引用来源。',
      '',
      ...blocks,
    ].join('\n')
    return { prompt, citations, degradedEmbedding: result.degradedEmbedding }
  }
}
