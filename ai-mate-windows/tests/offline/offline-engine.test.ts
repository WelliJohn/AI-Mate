/**
 * 离线引擎纯逻辑测试（不依赖 Electron，可在无 GUI 的 CI 直接运行）：
 *   node --experimental-strip-types --loader ./tests/offline/ts-loader.mjs --test tests/offline/
 */
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { fnv1a, extractFeatures, HashEmbedding, l2Normalize } from '../../src/main/offline/embedding.ts'
import { chunkDocument, splitSections, estimateTokens, windowSplit } from '../../src/main/offline/chunker.ts'
import { buildBm25Stats, bm25Search, termFrequency } from '../../src/main/offline/bm25.ts'
import { LocalVectorStore, rrfFuse } from '../../src/main/offline/vector-store.ts'
import { CapabilityDegrader, decideTier, capabilityMatrix } from '../../src/main/offline/degradation.ts'
import { LocalRagService } from '../../src/main/offline/local-rag.ts'
import { LocalAgentScheduler } from '../../src/main/offline/planner.ts'
import { HASH_EMBED_DIM } from '../../src/main/offline/types.ts'

let tmpRoot: string
beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aimate-offline-test-'))
})
afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

test('fnv1a 确定性与特征抽取（含中文 bigram）', () => {
  assert.equal(fnv1a('hello'), fnv1a('hello'))
  assert.notEqual(fnv1a('hello'), fnv1a('world'))
  const features = extractFeatures('本地离线 Ollama 测试')
  assert.ok(features.includes('w:ollama'))
  assert.ok(features.some((f) => f.startsWith('b:')))
  assert.ok(features.some((f) => f.startsWith('c:')))
})

test('哈希向量维度正确且 L2 归一化', () => {
  const emb = new HashEmbedding()
  const v = emb.embedSync('人工智能与本地知识库')
  assert.equal(v.length, HASH_EMBED_DIM)
  const norm = Math.sqrt(v.reduce((sum, x) => sum + x * x, 0))
  assert.ok(Math.abs(norm - 1) < 1e-9)
  // 相同文本向量一致（确定性）。
  assert.deepEqual(emb.embedSync('同一句话'), emb.embedSync('同一句话'))
})

test('l2Normalize 零向量安全', () => {
  assert.deepEqual(l2Normalize([0, 0, 0]), [0, 0, 0])
})

test('标题切片：识别 Markdown 与条款编号、维护标题路径', () => {
  const text = [
    '# 第一章 总则',
    '本章规定系统的总体要求。'.repeat(5),
    '## 1.1 适用范围',
    '本标准适用于本地部署场景。'.repeat(5),
    '### 1.1.1 术语',
    '术语定义内容。'.repeat(5),
  ].join('\n')
  const sections = splitSections(text)
  assert.ok(sections.length >= 3)
  assert.deepEqual(sections[0].headingPath, ['第一章 总则'])
  const nested = sections.find((s) => s.headingPath.some((h) => h.includes('术语')))
  assert.ok(nested)
  assert.ok(nested.headingPath.some((h) => h.includes('适用范围')))
  assert.deepEqual(nested.headingPath[2], '1.1.1 术语')
})

test('无标题文本退化为单小节', () => {
  const sections = splitSections('这是一段没有任何标题的普通文本，只有正文内容。')
  assert.equal(sections.length, 1)
  assert.deepEqual(sections[0].headingPath, [])
})

test('窗口切片遵守 maxTokens 且生成重叠', () => {
  const text = '人工智能本地部署离线检索测试。'.repeat(60)
  const pieces = windowSplit(text, 40, 10)
  assert.ok(pieces.length >= 2)
  for (const piece of pieces) assert.ok(estimateTokens(piece) <= 60)
})

test('父子切片生成子块并保留父块文本', () => {
  const text = '# 标题\n' + '本地知识库检索与向量召回的内容。'.repeat(40)
  const chunks = chunkDocument(text)
  assert.ok(chunks.length > 0)
  for (const chunk of chunks) {
    assert.ok(chunk.parentText.length >= chunk.text.length)
    assert.ok(chunk.tokenCount > 0)
  }
})

test('BM25 命中相关切片且给无关查询零分', () => {
  const text = '向量检索是本地知识库的核心能力，支持离线语义召回。'
  const chunks = chunkDocument(text).map((c, i) => ({
    id: `c${i}`, documentId: 'd1', parentId: 'p1', vector: [], ordinal: i,
    text: c.text, parentText: c.parentText, headingPath: c.headingPath,
    terms: termFrequency(c.text), tokenCount: c.tokenCount,
  }))
  const stats = buildBm25Stats(chunks)
  const hits = bm25Search('向量检索', chunks, stats, 5)
  assert.ok(hits.length > 0)
  assert.ok(hits[0].score > 0)
  const none = bm25Search('完全不相关的量子纠缠话题', chunks, stats, 5)
  assert.equal(none.length, 0)
})

test('LocalVectorStore 持久化、混合检索与父子回溯', async () => {
  const dir = path.join(tmpRoot, 'kb')
  const emb = new HashEmbedding()
  const store = new LocalVectorStore(dir, emb)
  const doc = await store.addDocument({
    name: '离线部署指南.md',
    text: '# 离线部署\n' + 'Ollama 提供本地大模型推理，支持完全离线运行。'.repeat(20)
      + '\n## 向量库\n' + '嵌入式向量库把切片向量保存在本地文件，无需独立服务。'.repeat(20),
  })
  assert.equal(store.stats.documents, 1)
  assert.ok(store.stats.chunks > 1)

  // 重新打开：从磁盘加载，维度与 embeddingId 兼容。
  const reopened = new LocalVectorStore(dir, new HashEmbedding())
  assert.ok(reopened.isCompatible())
  const result = await reopened.search('如何在没有网络时运行本地大模型', { topK: 5 })
  assert.ok(result.hits.length > 0)
  assert.ok(result.contexts.length >= 1)
  assert.ok(result.contexts.every((c) => c.documentId === doc.id))
  assert.equal(result.degradedEmbedding, true) // 哈希向量标记
  // 父块去重
  const uniqueParents = new Set(result.contexts.map((c) => c.text))
  assert.equal(uniqueParents.size, result.contexts.length)
})

test('空白名单检索安全返回空（不退化为全库）', async () => {
  const dir = path.join(tmpRoot, 'kb-empty')
  const store = new LocalVectorStore(dir, new HashEmbedding())
  await store.addDocument({ name: 'a.md', text: '保密内容 '.repeat(30) })
  const result = await store.search('保密', { documentIds: [] })
  assert.equal(result.contexts.length, 0)
  assert.equal(result.hits.length, 0)
})

test('维度不兼容触发重建判断', async () => {
  const dir = path.join(tmpRoot, 'kb-dim')
  const first = new LocalVectorStore(dir, new HashEmbedding())
  await first.addDocument({ name: 'a.md', text: '用于落盘索引的初始文档内容。'.repeat(10) })
  // 构造一个不同 id / 维度的伪 embedding 模拟模型切换。
  const other = {
    id: 'ollama:bge-m3', dim: 768,
    embed: async () => new Array(768).fill(0),
    embedBatch: async (texts: string[]) => texts.map(() => new Array(768).fill(0)),
  }
  const second = new LocalVectorStore(dir, other as unknown as HashEmbedding)
  assert.equal(second.isCompatible(), false)
})

test('RRF 融合稠密与稀疏两路', () => {
  const mk = (id: string) => ({
    chunk: { id } as never, score: 0,
  })
  const dense = [mk('a'), mk('b'), mk('c')]
  const sparse = [mk('b'), mk('a'), mk('d')]
  const fused = rrfFuse(dense, sparse, 4)
  // a、b 同时出现在两路，应排在只出现一路的 c、d 前。
  assert.ok(['a', 'b'].includes(fused[0].chunk.id as unknown as string))
  assert.equal(fused.length, 4)
  const both = fused.find((f) => (f.chunk.id as unknown as string) === 'b')
  assert.equal(both?.source, 'fused')
})

test('降级决策：auto 模式逐级回退', () => {
  assert.equal(decideTier('auto', { cloudReachable: true, ollamaReachable: true, chatModelReady: true, hasLocalIndex: true }), 'full')
  assert.equal(decideTier('auto', { cloudReachable: false, ollamaReachable: true, chatModelReady: true, hasLocalIndex: true }), 'local-llm')
  assert.equal(decideTier('auto', { cloudReachable: false, ollamaReachable: false, chatModelReady: false, hasLocalIndex: true }), 'local-cpu')
  assert.equal(decideTier('auto', { cloudReachable: false, ollamaReachable: false, chatModelReady: false, hasLocalIndex: false }), 'restricted')
})

test('降级即时、恢复带滞回防抖', () => {
  const changes: string[] = []
  const degrader = new CapabilityDegrader('full', {
    recoveryThreshold: 2,
    onTierChange: (next, prev) => changes.push(`${prev}->${next}`),
  })
  // 云端丢失：立即降级。
  degrader.update('auto', { cloudReachable: false, ollamaReachable: true, chatModelReady: true, hasLocalIndex: true })
  assert.equal(degrader.current(), 'local-llm')
  // 云端恢复第一次：未过阈值，保持。
  degrader.update('auto', { cloudReachable: true, ollamaReachable: true, chatModelReady: true, hasLocalIndex: true })
  assert.equal(degrader.current(), 'local-llm')
  // 第二次：恢复。
  degrader.update('auto', { cloudReachable: true, ollamaReachable: true, chatModelReady: true, hasLocalIndex: true })
  assert.equal(degrader.current(), 'full')
  assert.deepEqual(changes, ['full->local-llm', 'local-llm->full'])
})

test('能力矩阵在受限模式禁用生成但保留历史与文档检索', () => {
  const restricted = capabilityMatrix('restricted')
  assert.equal(restricted.generation, false)
  assert.equal(restricted.history, true)
  assert.equal(restricted.documentSearch, true)
  const full = capabilityMatrix('full')
  assert.equal(full.cloudKnowledge, true)
})

test('LocalRagService 白名单检索与引用 Prompt 组装', async () => {
  const dir = path.join(tmpRoot, 'rag')
  const rag = new LocalRagService(dir, { baseUrl: 'http://127.0.0.1:11434', chatModel: 'qwen', embedModel: '', timeoutMs: 1000 })
  const doc = await rag.ingest({ name: '规范.txt', text: '设备授权激活采用机器指纹与离线激活码双重校验。'.repeat(20) })
  const result = await rag.retrieve('设备怎么激活授权', [doc.id], 5)
  const names = new Map([[doc.id, '规范.txt']])
  const built = rag.buildContextPrompt(result, names)
  assert.ok(built.prompt.includes('【来源 1】'))
  assert.equal(built.citations[0].name, '规范.txt')
  // 空白名单
  const empty = await rag.retrieve('x', [])
  assert.equal(empty.contexts.length, 0)
})

test('LocalAgentScheduler 队列、并发、取消与重启恢复', async () => {
  const dir = path.join(tmpRoot, 'sched')
  const ran: string[] = []
  const runner = async (task: { id: string }, signal: AbortSignal) => {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, 20)
      signal.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(new Error('aborted'))
      })
    })
    ran.push(task.id)
  }
  const scheduler = new LocalAgentScheduler(dir, runner, 1)
  const t1 = scheduler.enqueue({ sessionId: 's1', input: '任务一' })
  const t2 = scheduler.enqueue({ sessionId: 's1', input: '任务二' })
  await new Promise((r) => setTimeout(r, 80))
  assert.deepEqual(ran, [t1.id, t2.id])
  assert.ok(scheduler.historyList().every((t) => t.status === 'completed'))

  // 取消一个排队任务。
  const t3 = scheduler.enqueue({ sessionId: 's2', input: '长任务' })
  assert.equal(scheduler.cancel(t3.id), true)

  // 重启恢复：新调度器读取落盘文件（构造 runner 不会立即执行历史）。
  const recovered = new LocalAgentScheduler(dir, async () => {}, 1)
  assert.ok(recovered.list().length + recovered.historyList().length >= 2)
})
