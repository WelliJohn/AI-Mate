/**
 * BM25 稀疏检索（Okapi BM25）。
 * 词元切分与 embedding 的特征提取保持一致（拉丁词 + 中文单字/二元组），
 * 这样稠密向量与稀疏词项在同一词表空间工作，融合更稳定。
 */
import { extractFeatures } from './embedding'
import type { OfflineChunk } from './types'

/**
 * BM25 专用词元：在通用特征（拉丁词 + 中文单字 + bigram）基础上，剔除中文单字。
 * 原因：单字在中文语料里文档频率极高、IDF 很低，容易让无关查询（仅偶然共用常用字）
 * 误命中；中文语义以 bigram 为主，单字仍可通过 bigram 命中，检索更精准。
 */
function bm25Tokens(text: string): string[] {
  return extractFeatures(text).filter((feature) => !feature.startsWith('c:'))
}

export interface Bm25Stats {
  /** 文档（切片）总数。 */
  docCount: number
  /** 平均文档长度（词项数）。 */
  avgDocLen: number
  /** 词项 -> 出现该词项的文档数。 */
  documentFrequency: Record<string, number>
}

const B = 0.75
const K1 = 1.5

export function tokenize(text: string): string[] {
  return bm25Tokens(text)
}

/** 统计词项在单个切片内的词频。 */
export function termFrequency(text: string): Record<string, number> {
  const tf: Record<string, number> = {}
  for (const term of tokenize(text)) tf[term] = (tf[term] || 0) + 1
  return tf
}

export function buildBm25Stats(chunks: Pick<OfflineChunk, 'terms' | 'tokenCount'>[]): Bm25Stats {
  const documentFrequency: Record<string, number> = {}
  let totalLen = 0
  for (const chunk of chunks) {
    totalLen += chunk.tokenCount || Object.values(chunk.terms).reduce((a, b) => a + b, 0)
    for (const term of Object.keys(chunk.terms)) documentFrequency[term] = (documentFrequency[term] || 0) + 1
  }
  const docCount = chunks.length
  return {
    docCount,
    avgDocLen: docCount ? totalLen / docCount : 0,
    documentFrequency,
  }
}

function idf(term: string, stats: Bm25Stats): number {
  const df = stats.documentFrequency[term] || 0
  // BM25+ 风格的非负 IDF，避免生僻词出现负权重。
  return Math.log(1 + (stats.docCount - df + 0.5) / (df + 0.5))
}

/** 对单个切片计算查询的 BM25 得分。 */
export function bm25Score(queryTerms: string[], chunk: OfflineChunk, stats: Bm25Stats): number {
  const docLen = chunk.tokenCount || 1
  const norm = 1 - B + B * (docLen / (stats.avgDocLen || 1))
  let score = 0
  for (const term of queryTerms) {
    const tf = chunk.terms[term]
    if (!tf) continue
    score += idf(term, stats) * ((tf * (K1 + 1)) / (tf + K1 * norm))
  }
  return score
}

export function bm25Search(query: string, chunks: OfflineChunk[], stats: Bm25Stats, topK: number) {
  const queryTerms = tokenize(query)
  return chunks
    .map((chunk) => ({ chunk, score: bm25Score(queryTerms, chunk, stats) }))
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((hit) => ({ ...hit, source: 'bm25' as const }))
}
