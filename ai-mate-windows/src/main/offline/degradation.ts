/**
 * 能力自动降级（纯逻辑，可单测）。
 *
 * 决策层级（高 -> 低）：
 *   full        云端网关可达且已登录：全功能
 *   local-llm   云端不可用，但本地 Ollama 聊天模型可用：本地对话/Agent/本地 RAG
 *   local-cpu   Ollama 不可用：仅哈希向量检索、规则应答、只读本地工具
 *   restricted  完全离线且无任何模型：仅本地文档检索与历史浏览，禁止生成类操作
 *
 * 带滞回（hysteresis）：降级即时生效，恢复需要连续 N 次探测成功，避免网络抖动导致
 * 模式来回横跳（flapping）。
 */
import type { CapabilityTier, OfflineRuntimeMode } from './types'

export interface ProbeInput {
  /** 云端网关是否可达（auto 模式下生效）。 */
  cloudReachable: boolean
  /** 本地 Ollama 服务是否可达。 */
  ollamaReachable: boolean
  /** 本地聊天模型是否已安装。 */
  chatModelReady: boolean
  /** 本地是否已有可检索的知识库内容。 */
  hasLocalIndex: boolean
}

/** 各能力层级下，功能点是否可用（驱动 UI 置灰与守卫拦截）。 */
export interface CapabilityMatrix {
  cloudModels: boolean
  localChat: boolean
  agentTools: boolean
  localRag: boolean
  documentSearch: boolean
  cloudKnowledge: boolean
  generation: boolean
  history: boolean
}

const MATRIX: Record<CapabilityTier, CapabilityMatrix> = {
  full: {
    cloudModels: true, localChat: true, agentTools: true, localRag: true,
    documentSearch: true, cloudKnowledge: true, generation: true, history: true,
  },
  'local-llm': {
    cloudModels: false, localChat: true, agentTools: true, localRag: true,
    documentSearch: true, cloudKnowledge: false, generation: true, history: true,
  },
  'local-cpu': {
    cloudModels: false, localChat: false, agentTools: false, localRag: true,
    documentSearch: true, cloudKnowledge: false, generation: false, history: true,
  },
  restricted: {
    cloudModels: false, localChat: false, agentTools: false, localRag: false,
    documentSearch: true, cloudKnowledge: false, generation: false, history: true,
  },
}

export function capabilityMatrix(tier: CapabilityTier): CapabilityMatrix {
  return MATRIX[tier]
}

/** 纯函数：根据模式与探测结果计算"理想"层级。 */
export function decideTier(mode: OfflineRuntimeMode, probe: ProbeInput): CapabilityTier {
  if (mode === 'cloud') {
    // 云端锁定模式：不可达即受限（不允许静默切本地，保证可预期）。
    return probe.cloudReachable ? 'full' : 'restricted'
  }
  if (mode === 'offline') {
    if (probe.ollamaReachable && probe.chatModelReady) return 'local-llm'
    if (probe.hasLocalIndex) return 'local-cpu'
    return 'restricted'
  }
  // auto：优先云端，逐级降级。
  if (probe.cloudReachable) return 'full'
  if (probe.ollamaReachable && probe.chatModelReady) return 'local-llm'
  if (probe.hasLocalIndex) return 'local-cpu'
  return 'restricted'
}

export interface DegraderOptions {
  /** 恢复需要连续成功的探测次数（默认 2）。 */
  recoveryThreshold?: number
  onTierChange?: (next: CapabilityTier, prev: CapabilityTier, reason: string) => void
}

export class CapabilityDegrader {
  private tier: CapabilityTier = 'restricted'
  private recoveryStreak = 0
  private readonly recoveryThreshold: number
  private readonly onTierChange?: DegraderOptions['onTierChange']

  constructor(initial: CapabilityTier = 'restricted', options: DegraderOptions = {}) {
    this.tier = initial
    this.recoveryThreshold = options.recoveryThreshold ?? 2
    this.onTierChange = options.onTierChange
  }

  current(): CapabilityTier {
    return this.tier
  }

  matrix(): CapabilityMatrix {
    return capabilityMatrix(this.tier)
  }

  /**
   * 接收一次探测结果并更新层级。
   * 降级（ideal 低于当前）立即生效；升级（ideal 高于当前）需要连续 recoveryThreshold 次。
   */
  update(mode: OfflineRuntimeMode, probe: ProbeInput): CapabilityTier {
    const ideal = decideTier(mode, probe)
    const rank: CapabilityTier[] = ['restricted', 'local-cpu', 'local-llm', 'full']
    const currentRank = rank.indexOf(this.tier)
    const idealRank = rank.indexOf(ideal)

    if (idealRank === currentRank) {
      this.recoveryStreak = 0
      return this.tier
    }
    if (idealRank < currentRank) {
      // 降级立即生效。
      const prev = this.tier
      this.tier = ideal
      this.recoveryStreak = 0
      this.onTierChange?.(this.tier, prev, 'capability-lost')
      return this.tier
    }
    // 升级：累计连续成功。
    this.recoveryStreak += 1
    if (this.recoveryStreak >= this.recoveryThreshold) {
      const prev = this.tier
      this.tier = ideal
      this.recoveryStreak = 0
      this.onTierChange?.(this.tier, prev, 'capability-recovered')
    }
    return this.tier
  }

  /** 用户手动切换模式时重置滞回计数。 */
  reset(): void {
    this.recoveryStreak = 0
  }
}

/** 面向用户的降级原因文案（设置页/Toast 复用）。 */
export function tierLabel(tier: CapabilityTier): string {
  switch (tier) {
    case 'full': return '云端全功能'
    case 'local-llm': return '本地模型模式'
    case 'local-cpu': return '本地精简模式（无生成模型）'
    case 'restricted': return '受限离线模式'
  }
}
