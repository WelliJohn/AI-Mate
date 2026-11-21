/**
 * 社区开源版 —— 本地离线模式公共类型。
 *
 * 设计原则：
 * 1. 本目录下的"纯逻辑"模块（embedding / vector-store / rag / degradation / planner）
 *    只依赖 Node 内置能力，不 import electron，便于在无 GUI 的 CI 中用 node:test 直接验证；
 * 2. 与 Electron / userData / 加密存储相关的装配逻辑放在 services 层（offline-mode 等）；
 * 3. 离线模式复用线上同一套 AgentOrchestrator 与本地工具，仅在运行时切换 ModelClient 的
 *    ProviderSettings（指向本地 Ollama），因此不重复实现工具执行与权限体系。
 */

/** 运行模式：云端网关 / 本地离线 / 自动（默认云端，故障自动降级到本地）。 */
export type OfflineRuntimeMode = 'cloud' | 'offline' | 'auto'

/** Ollama / 本地 OpenAI 兼容服务的连接配置。 */
export interface OllamaConfig {
  /** 形如 http://127.0.0.1:11434，内部会规范化为 /v1 OpenAI 兼容地址。 */
  baseUrl: string
  /** 本地聊天模型，如 qwen2.5:7b-instruct。 */
  chatModel: string
  /** 本地向量模型，如 bge-m3；为空时使用内置哈希向量（零下载兜底）。 */
  embedModel?: string
  /** 单次请求超时（毫秒）。 */
  timeoutMs: number
}

/** 能力自动降级级别，从高到低。 */
export type CapabilityTier =
  | 'full'        // 云端全功能（含付费大模型、云端知识库、云转写）
  | 'local-llm'   // 本地 Ollama 可用：本地对话/Agent/本地 RAG
  | 'local-cpu'   // Ollama 不可用：仅哈希向量检索、规则应答、只读工具
  | 'restricted'  // 完全离线且无本地模型：仅本地文档检索与历史浏览，禁止生成类操作

/** 本地知识库文档（原始文件）。 */
export interface OfflineDocument {
  id: string
  /** 相对工作区的路径或上传文件名。 */
  name: string
  /** 文档类型后缀（小写，不含点）。 */
  ext: string
  /** 抽取后的纯文本全文。 */
  text: string
  /** 字节大小。 */
  size: number
  /** 入库时间戳。 */
  createdAt: number
  /** 切片数量。 */
  chunkCount: number
  /** 文档级标签（可选）。 */
  tags: string[]
}

/** 检索切片（子块），命中后可回溯父块。 */
export interface OfflineChunk {
  id: string
  documentId: string
  /** 父块 id：子块检索命中后，用父块内容进入 LLM 上下文。 */
  parentId: string
  text: string
  /** 父块文本（喂给 LLM 的上下文）。 */
  parentText: string
  /** 标题路径（如 "第一章 > 1.2 定义"），无标题时为空。 */
  headingPath: string[]
  /** 文档内顺序序号。 */
  ordinal: number
  /** 向量（与 embedding 维度一致），持久化到本地文件。 */
  vector: number[]
  /** BM25 词项 -> 词频，用于稀疏检索。 */
  terms: Record<string, number>
  tokenCount: number
}

/** 一次混合检索命中的候选。 */
export interface RetrievalHit {
  chunk: OfflineChunk
  score: number
  /** 命中来源，便于解释与调试。 */
  source: 'dense' | 'bm25' | 'fused'
}

/** RAG 检索结果。 */
export interface RagResult {
  query: string
  hits: RetrievalHit[]
  /** 去重后的父块上下文（已按文档权限/白名单过滤后的可用上下文）。 */
  contexts: Array<{ documentId: string; headingPath: string[]; text: string; score: number }>
  timings: { embedMs: number; searchMs: number; totalMs: number }
  /** 是否走了零下载哈希向量（无 Ollama embed 模型时）。 */
  degradedEmbedding: boolean
}

/** 本地持久化审计记录（纯离线包会进一步强化为防篡改链）。 */
export interface OfflineAuditEntry {
  ts: number
  category: 'model' | 'tool' | 'rag' | 'mode' | 'auth' | 'export'
  action: string
  /** 已脱敏的关键参数。 */
  detail?: Record<string, unknown>
  status: 'ok' | 'denied' | 'error'
}

/** 本地 Agent 任务（无后端时由主进程内置调度器执行）。 */
export interface LocalAgentTask {
  id: string
  sessionId: string
  input: string
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
  createdAt: number
  startedAt?: number
  finishedAt?: number
  error?: string
  steps: number
}

/** 离线模式整体健康状态，供 UI 与降级决策使用。 */
export interface OfflineHealth {
  mode: OfflineRuntimeMode
  tier: CapabilityTier
  ollamaReachable: boolean
  ollamaModels: string[]
  embedModelAvailable: boolean
  documentCount: number
  chunkCount: number
  /** 云端网关最近一次可达时间戳（auto 模式探测用）。 */
  cloudReachableAt?: number
  checkedAt: number
}

/** 默认本地 Ollama 配置。 */
export const DEFAULT_OLLAMA: OllamaConfig = {
  baseUrl: 'http://127.0.0.1:11434',
  chatModel: 'qwen2.5:7b-instruct',
  embedModel: 'bge-m3',
  timeoutMs: 30000,
}

/** 本地向量维度（哈希向量固定维度；真实 Ollama embed 以其返回维度为准并做适配）。 */
export const HASH_EMBED_DIM = 512
