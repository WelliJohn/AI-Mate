/**
 * OfflineModeManager —— 离线模式与现有 Electron 装配层之间的桥梁。
 *
 * 职责：
 * - 持有离线设置（模式、Ollama 配置），持久化到 userData/offline-settings.json；
 * - 装配 OllamaClient、LocalRagService、CapabilityDegrader；
 * - 周期性健康探测（云端 + 本地），驱动能力层级降级/恢复（带滞回）；
 * - 产出离线 ModelClient 所需的 ProviderSettings（指向本地 Ollama，命中免 Key 豁免）；
 * - 为 modelFactory / IPC 守卫提供统一判定：离线模式下绕过 assertAiMateSession；
 * - 关键动作写入与线上一致的 store.audit()，落到 audit.jsonl。
 */
import fs from 'node:fs'
import path from 'node:path'
import type { AppSettings, ProviderSettings } from '../../shared/types'
import { CapabilityDegrader, capabilityMatrix, tierLabel, type CapabilityMatrix } from './degradation'
import { OllamaClient, toOpenAIBaseUrl } from './ollama-client'
import { LocalRagService } from './local-rag'
import { DEFAULT_OLLAMA, type CapabilityTier, type OfflineHealth, type OfflineRuntimeMode, type OllamaConfig } from './types'

export interface OfflineSettings {
  mode: OfflineRuntimeMode
  ollama: OllamaConfig
  /** 自动模式下云端探测间隔（毫秒）。 */
  healthIntervalMs: number
  /** 离线时是否允许本地 Agent 执行写文件类工具（默认仅只读）。 */
  allowLocalWriteTools: boolean
}

export const DEFAULT_OFFLINE_SETTINGS: OfflineSettings = {
  mode: 'auto',
  ollama: { ...DEFAULT_OLLAMA },
  healthIntervalMs: 15000,
  allowLocalWriteTools: false,
}

const OLLAMA_PROVIDER_NAME = '本地 Ollama（离线）'

type AuditFn = (entry: Record<string, unknown>) => void
type CloudProbe = () => Promise<boolean>

export class OfflineModeManager {
  private settings: OfflineSettings
  private readonly settingsFile: string
  private readonly degrader: CapabilityDegrader
  private readonly ollamaClient: OllamaClient
  private readonly rag: LocalRagService
  private health: OfflineHealth
  private timer: NodeJS.Timeout | undefined
  private listeners = new Set<(health: OfflineHealth) => void>()

  constructor(
    private readonly userDataDir: string,
    private readonly audit: AuditFn,
    private readonly cloudProbe?: CloudProbe,
    fetchImpl: typeof fetch = fetch,
  ) {
    this.settingsFile = path.join(userDataDir, 'offline-settings.json')
    this.settings = this.loadSettings()
    this.ollamaClient = new OllamaClient(this.settings.ollama, fetchImpl)
    this.rag = new LocalRagService(path.join(userDataDir, 'offline-kb'), this.settings.ollama, undefined, fetchImpl)
    this.degrader = new CapabilityDegrader('restricted', {
      onTierChange: (next, prev, reason) => {
        this.audit({ category: 'mode', action: 'capability-tier-change', detail: { from: prev, to: next, reason, label: tierLabel(next) }, status: 'ok' })
      },
    })
    this.health = {
      mode: this.settings.mode,
      tier: 'restricted',
      ollamaReachable: false,
      ollamaModels: [],
      embedModelAvailable: false,
      documentCount: 0,
      chunkCount: 0,
      checkedAt: Date.now(),
    }
  }

  private loadSettings(): OfflineSettings {
    try {
      if (fs.existsSync(this.settingsFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.settingsFile, 'utf8')) as Partial<OfflineSettings>
        return {
          ...DEFAULT_OFFLINE_SETTINGS,
          ...parsed,
          ollama: { ...DEFAULT_OFFLINE_SETTINGS.ollama, ...(parsed.ollama || {}) },
        }
      }
    } catch {
      // 配置损坏则回退默认。
    }
    return { ...DEFAULT_OFFLINE_SETTINGS, ollama: { ...DEFAULT_OLLAMA } }
  }

  getSettings(): OfflineSettings {
    return JSON.parse(JSON.stringify(this.settings)) as OfflineSettings
  }

  async updateSettings(patch: Partial<OfflineSettings>): Promise<OfflineSettings> {
    this.settings = {
      ...this.settings,
      ...patch,
      ollama: { ...this.settings.ollama, ...(patch.ollama || {}) },
    }
    const tmp = `${this.settingsFile}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(this.settings, null, 2), 'utf8')
    fs.renameSync(tmp, this.settingsFile)
    this.degrader.reset()
    this.audit({ category: 'mode', action: 'offline-settings-update', detail: { mode: this.settings.mode, chatModel: this.settings.ollama.chatModel }, status: 'ok' })
    await this.probeOnce()
    return this.getSettings()
  }

  getRag(): LocalRagService {
    return this.rag
  }

  getTier(): CapabilityTier {
    return this.degrader.current()
  }

  getCapability(): CapabilityMatrix {
    return this.degrader.matrix()
  }

  getHealth(): OfflineHealth {
    return { ...this.health }
  }

  onHealthChange(listener: (health: OfflineHealth) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** 当前是否应绕过云端会话守卫（离线/offline，或 auto 下已降级到本地层级）。 */
  shouldBypassCloudSession(): boolean {
    if (this.settings.mode === 'offline') return true
    if (this.settings.mode === 'auto') return this.degrader.current() !== 'full'
    return false
  }

  /** 离线模式下产出给现有 ModelClient 的 ProviderSettings（本地、免 Key）。 */
  buildLocalProvider(current: ProviderSettings): ProviderSettings {
    return {
      ...current,
      name: OLLAMA_PROVIDER_NAME,
      baseURL: toOpenAIBaseUrl(this.settings.ollama),
      model: this.settings.ollama.chatModel,
      hasApiKey: false,
      apiKeyEncrypted: undefined,
    }
  }

  /** modelFactory 调用：离线可用则返回本地 provider，否则返回 undefined 走原云端逻辑。 */
  resolveProvider(current: ProviderSettings): ProviderSettings | undefined {
    if (this.settings.mode === 'cloud') return undefined
    if (this.settings.mode === 'offline') {
      const tier = this.degrader.current()
      if (capabilityMatrix(tier).localChat) return this.buildLocalProvider(current)
      throw new Error('当前为受限离线模式：本地聊天模型不可用，请先在设置中安装并启动 Ollama 模型')
    }
    // auto：降级到本地 LLM 时切换。
    if (this.degrader.current() === 'local-llm') return this.buildLocalProvider(current)
    if (this.degrader.current() === 'local-cpu' || this.degrader.current() === 'restricted') {
      throw new Error('云端不可用且本地无聊天模型，已降级为只读检索模式，无法发起生成任务')
    }
    return undefined
  }

  /** 单次健康探测：云端（可选）+ Ollama + 本地库统计。 */
  async probeOnce(): Promise<OfflineHealth> {
    const ollamaHealth = await this.ollamaClient.health(this.settings.ollama)
    let cloudReachable = false
    if (this.settings.mode !== 'offline' && this.cloudProbe) {
      try {
        cloudReachable = await this.cloudProbe()
      } catch {
        cloudReachable = false
      }
    }
    let documentCount = 0
    let chunkCount = 0
    try {
      const stats = await this.rag.stats()
      documentCount = stats.documents
      chunkCount = stats.chunks
    } catch {
      // 索引尚未初始化时统计为 0。
    }
    const tier = this.degrader.update(this.settings.mode, {
      cloudReachable,
      ollamaReachable: ollamaHealth.reachable,
      chatModelReady: ollamaHealth.chatModelInstalled,
      hasLocalIndex: documentCount > 0,
    })
    this.health = {
      mode: this.settings.mode,
      tier,
      ollamaReachable: ollamaHealth.reachable,
      ollamaModels: ollamaHealth.models.map((m) => m.name),
      embedModelAvailable: ollamaHealth.embedModelInstalled,
      documentCount,
      chunkCount,
      cloudReachableAt: cloudReachable ? Date.now() : this.health.cloudReachableAt,
      checkedAt: Date.now(),
    }
    for (const listener of this.listeners) listener(this.getHealth())
    return this.getHealth()
  }

  start(): void {
    void this.probeOnce()
    if (this.timer) clearInterval(this.timer)
    this.timer = setInterval(() => void this.probeOnce(), this.settings.healthIntervalMs)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
  }

  /** 引导用户拉取本地模型（带进度回调）。 */
  async pullModel(model: string, onProgress?: (percent: number) => void): Promise<void> {
    this.audit({ category: 'model', action: 'ollama-pull-start', detail: { model }, status: 'ok' })
    try {
      await this.ollamaClient.pull(model, onProgress)
      this.audit({ category: 'model', action: 'ollama-pull-done', detail: { model }, status: 'ok' })
      await this.probeOnce()
    } catch (error) {
      this.audit({ category: 'model', action: 'ollama-pull-failed', detail: { model, error: error instanceof Error ? error.message : String(error) }, status: 'error' })
      throw error
    }
  }
}
