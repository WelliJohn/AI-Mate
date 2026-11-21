/**
 * 嵌入式本地向量库（零外部服务、文件型持久化）。
 *
 * 存储拆分为两个文件，避免切换 embedding 时丢失原始文档：
 * - documents.json：原始文档全文（与向量模型无关，长期保留）；
 * - vector-index.json：manifest + 切片向量（与 embedding 模型/维度绑定，可重建）。
 *
 * 检索：稠密余弦（向量已 L2 归一化，点积即余弦）+ Okapi BM25，RRF 融合；
 * 子块命中 -> 父块去重后进入 LLM 上下文。写入采用临时文件 + 原子 rename，防止半写损坏。
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { EmbeddingProvider } from './embedding'
import { bm25Search, buildBm25Stats, termFrequency } from './bm25'
import { chunkDocument, DEFAULT_CHUNK_CONFIG, estimateTokens, type ChunkConfig } from './chunker'
import type { OfflineChunk, OfflineDocument, RagResult, RetrievalHit } from './types'

interface StoreManifest {
  version: 1
  embeddingId: string
  dim: number
  chunkConfig: ChunkConfig
  createdAt: number
  updatedAt: number
}

interface IndexData {
  manifest: StoreManifest
  chunks: OfflineChunk[]
}

const RRF_K = 60

function atomicWrite(file: string, payload: unknown): void {
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8')
  fs.renameSync(tmp, file)
}

export class LocalVectorStore {
  private documents: OfflineDocument[] = []
  private chunks: OfflineChunk[] = []
  private manifest: StoreManifest
  private readonly indexFile: string
  private readonly docsFile: string
  private dirty = false
  private readonly dir: string
  private embedding: EmbeddingProvider
  private readonly chunkConfig: ChunkConfig

  constructor(dir: string, embedding: EmbeddingProvider, chunkConfig: ChunkConfig = DEFAULT_CHUNK_CONFIG) {
    this.dir = dir
    this.embedding = embedding
    this.chunkConfig = chunkConfig
    fs.mkdirSync(dir, { recursive: true })
    this.indexFile = path.join(dir, 'vector-index.json')
    this.docsFile = path.join(dir, 'documents.json')
    const fresh: StoreManifest = {
      version: 1,
      embeddingId: this.embedding.id,
      dim: this.embedding.dim,
      chunkConfig: this.chunkConfig,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    this.manifest = this.loadOrInit(fresh)
  }

  private loadOrInit(fresh: StoreManifest): StoreManifest {
    if (fs.existsSync(this.docsFile)) {
      try {
        this.documents = JSON.parse(fs.readFileSync(this.docsFile, 'utf8')) as OfflineDocument[]
      } catch {
        fs.renameSync(this.docsFile, `${this.docsFile}.corrupt-${Date.now()}`)
        this.documents = []
      }
    }
    if (!fs.existsSync(this.indexFile)) return fresh
    try {
      const parsed = JSON.parse(fs.readFileSync(this.indexFile, 'utf8')) as IndexData
      if (parsed.manifest?.dim === this.embedding.dim && parsed.manifest?.embeddingId === this.embedding.id) {
        this.chunks = parsed.chunks || []
        return parsed.manifest
      }
      // 不兼容：备份旧向量索引，保留原文档，交由上层 reindex。
      fs.renameSync(this.indexFile, `${this.indexFile}.incompatible-${Date.now()}`)
      return parsed.manifest
    } catch {
      fs.renameSync(this.indexFile, `${this.indexFile}.corrupt-${Date.now()}`)
      return fresh
    }
  }

  /** 索引与当前 embedding 是否匹配；不匹配时需要 reindex。 */
  isCompatible(): boolean {
    return this.manifest.embeddingId === this.embedding.id && this.manifest.dim === this.embedding.dim
  }

  get stats(): { documents: number; chunks: number; dim: number; embeddingId: string } {
    return {
      documents: this.documents.length,
      chunks: this.chunks.length,
      dim: this.manifest.dim,
      embeddingId: this.manifest.embeddingId,
    }
  }

  /** 加入一篇文档：抽取文本 -> 父子切片 -> 向量化 -> 持久化。 */
  async addDocument(input: { name: string; text: string; tags?: string[] }): Promise<OfflineDocument> {
    const ext = (input.name.split('.').pop() || 'txt').toLowerCase()
    const rawChunks = chunkDocument(input.text, this.chunkConfig)
    const vectors = await this.embedding.embedBatch(rawChunks.map((c) => c.text))
    const documentId = randomUUID()
    const document: OfflineDocument = {
      id: documentId,
      name: input.name,
      ext,
      text: input.text,
      size: Buffer.byteLength(input.text, 'utf8'),
      createdAt: Date.now(),
      chunkCount: rawChunks.length,
      tags: input.tags || [],
    }
    const newChunks: OfflineChunk[] = rawChunks.map((raw, index) => ({
      id: randomUUID(),
      documentId,
      parentId: `${documentId}:p:${Math.floor(index / 4)}`,
      text: raw.text,
      parentText: raw.parentText,
      headingPath: raw.headingPath,
      ordinal: index,
      vector: vectors[index],
      terms: termFrequency(raw.text),
      tokenCount: raw.tokenCount || estimateTokens(raw.text),
    }))
    this.documents.push(document)
    this.chunks.push(...newChunks)
    this.touch()
    await this.flush()
    return document
  }

  removeDocument(documentId: string): boolean {
    const before = this.documents.length
    this.documents = this.documents.filter((d) => d.id !== documentId)
    this.chunks = this.chunks.filter((c) => c.documentId !== documentId)
    if (this.documents.length !== before) {
      this.touch()
      void this.flush()
      return true
    }
    return false
  }

  listDocuments(): OfflineDocument[] {
    return [...this.documents].sort((a, b) => b.createdAt - a.createdAt)
  }

  /** 混合检索：稠密余弦 + BM25，RRF 融合，再回溯去重父块。 */
  async search(query: string, options: { topK?: number; documentIds?: string[]; parentTopN?: number } = {}): Promise<RagResult> {
    const started = Date.now()
    const topK = options.topK || 6
    const parentTopN = options.parentTopN || 4
    const allow = options.documentIds ? new Set(options.documentIds) : null
    const scoped = allow ? this.chunks.filter((c) => allow.has(c.documentId)) : this.chunks
    if (!scoped.length || !query.trim()) {
      return { query, hits: [], contexts: [], timings: { embedMs: 0, searchMs: 0, totalMs: 0 }, degradedEmbedding: false }
    }

    const embedStart = Date.now()
    const queryVector = await this.embedding.embed(query)
    const embedMs = Date.now() - embedStart

    const searchStart = Date.now()
    const dense = scoped
      .map((chunk) => ({ chunk, score: cosine(queryVector, chunk.vector) }))
      .filter((h) => h.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK * 3)
      .map((h) => ({ ...h, source: 'dense' as const }))
    const stats = buildBm25Stats(scoped)
    const sparse = bm25Search(query, scoped, stats, topK * 3)

    const hits = rrfFuse(dense, sparse, topK)
    const contexts = this.toParentContexts(hits, parentTopN)
    const searchMs = Date.now() - searchStart
    return {
      query,
      hits,
      contexts,
      timings: { embedMs, searchMs, totalMs: Date.now() - started },
      degradedEmbedding: this.embedding.id.startsWith('hash'),
    }
  }

  private toParentContexts(hits: RetrievalHit[], parentTopN: number): RagResult['contexts'] {
    const merged = new Map<string, RagResult['contexts'][number] & { ordinal: number }>()
    for (const hit of hits) {
      const key = `${hit.chunk.documentId}:${hit.chunk.parentId}`
      const existing = merged.get(key)
      if (!existing || hit.score > existing.score) {
        merged.set(key, {
          documentId: hit.chunk.documentId,
          headingPath: hit.chunk.headingPath,
          text: hit.chunk.parentText,
          score: hit.score,
          ordinal: hit.chunk.ordinal,
        })
      }
    }
    return [...merged.values()]
      .sort((a, b) => b.score - a.score || a.ordinal - b.ordinal)
      .slice(0, parentTopN)
      .map(({ ordinal: _ordinal, ...rest }) => rest)
  }

  /** 使用新的 embedding 重新向量化全部原始文档（切换模型/哈希->语义时调用），不丢原文。 */
  async reindex(newEmbedding: EmbeddingProvider): Promise<void> {
    this.embedding = newEmbedding
    this.chunks = []
    for (const doc of this.documents) {
      const rawChunks = chunkDocument(doc.text, this.chunkConfig)
      const vectors = await this.embedding.embedBatch(rawChunks.map((c) => c.text))
      this.chunks.push(...rawChunks.map((raw, index) => ({
        id: randomUUID(),
        documentId: doc.id,
        parentId: `${doc.id}:p:${Math.floor(index / 4)}`,
        text: raw.text,
        parentText: raw.parentText,
        headingPath: raw.headingPath,
        ordinal: index,
        vector: vectors[index],
        terms: termFrequency(raw.text),
        tokenCount: raw.tokenCount || estimateTokens(raw.text),
      })))
    }
    this.manifest = { ...this.manifest, embeddingId: this.embedding.id, dim: this.embedding.dim, updatedAt: Date.now() }
    this.dirty = true
    await this.flush()
  }

  private touch(): void {
    this.manifest = { ...this.manifest, updatedAt: Date.now() }
    this.dirty = true
  }

  /** 原子落盘：文档与索引分别写临时文件后 rename。 */
  async flush(): Promise<void> {
    if (!this.dirty) return
    atomicWrite(this.docsFile, this.documents)
    atomicWrite(this.indexFile, { manifest: this.manifest, chunks: this.chunks } satisfies IndexData)
    this.dirty = false
  }
}

function cosine(a: number[], b: number[]): number {
  if (!a || !b || a.length !== b.length) return 0
  let dot = 0
  for (let i = 0; i < a.length; i += 1) dot += a[i] * b[i]
  return dot
}

/** RRF 融合两路排序。 */
export function rrfFuse(
  dense: Array<{ chunk: OfflineChunk; score: number }>,
  sparse: Array<{ chunk: OfflineChunk; score: number }>,
  topK: number,
): RetrievalHit[] {
  const ranks = new Map<string, { chunk: OfflineChunk; fused: number; denseRank?: number; sparseRank?: number }>()
  dense.forEach((hit, index) => {
    const entry = ranks.get(hit.chunk.id) || { chunk: hit.chunk, fused: 0 }
    entry.denseRank = index + 1
    entry.fused += 1 / (RRF_K + index + 1)
    ranks.set(hit.chunk.id, entry)
  })
  sparse.forEach((hit, index) => {
    const entry = ranks.get(hit.chunk.id) || { chunk: hit.chunk, fused: 0 }
    entry.sparseRank = index + 1
    entry.fused += 1 / (RRF_K + index + 1)
    ranks.set(hit.chunk.id, entry)
  })
  return [...ranks.values()]
    .sort((a, b) => b.fused - a.fused)
    .slice(0, topK)
    .map((entry) => ({
      chunk: entry.chunk,
      score: entry.fused,
      source: entry.denseRank && entry.sparseRank ? 'fused' : entry.denseRank ? 'dense' : 'bm25',
    }))
}
