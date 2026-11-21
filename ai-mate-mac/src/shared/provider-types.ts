/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

/**
 * 模型服务 Provider 注册表的共享类型（主进程与渲染层共用）。
 * 明文 API Key 不出现在任何持久化/共享结构里，仅经 IPC 临时传参给主进程写入密钥箱。
 */

export type ProviderKind =
  | 'dashscope'
  | 'volcengine'
  | 'deepseek'
  | 'ollama'
  | 'openai-compatible'
  | 'gateway'

export interface ProviderModel {
  /** 实际请求使用的模型名 / 推理接入点 ID（发给上游的 model 字段）。 */
  id: string
  /** 界面展示名。 */
  label: string
  contextWindow?: number
  maxOutputTokens?: number
  supportsVision?: boolean
  supportsToolCalls?: boolean
}

/** 持久化到 providers.json 的结构（不含任何明文密钥）。 */
export interface ProviderProfile {
  id: string
  name: string
  kind: ProviderKind
  /** OpenAI 兼容根地址。 */
  baseURL: string
  /** 是否配置了 API Key；密文存系统密钥箱。Ollama / 免鉴权网关可为 false。 */
  hasApiKey: boolean
  models: ProviderModel[]
  /** 当前选中的模型 id（对应 models[].id）。 */
  activeModelId?: string
  temperature: number
  maxTokens: number
  timeoutSeconds?: number
  createdAt: number
  updatedAt: number
}

/** 新建/编辑 Provider 的入参（apiKey 仅表单提交时经 IPC 传入主进程）。 */
export interface ProviderDraft {
  id?: string
  name: string
  kind: ProviderKind
  baseURL: string
  /** 明文 Key，仅主进程接收后写入密钥箱；空串表示不修改/不设置。 */
  apiKey?: string
  /** 显式移除已保存的 Key（编辑时清空）。 */
  clearApiKey?: boolean
  models: ProviderModel[]
  activeModelId?: string
  temperature?: number
  maxTokens?: number
  timeoutSeconds?: number
}

export interface ProviderHealth {
  providerId: string
  ok: boolean
  latencyMs: number
  message: string
  checkedAt: number
}

/** Provider 预置模板。 */
export interface ProviderTemplate {
  kind: ProviderKind
  name: string
  baseURL: string
  requiresApiKey: boolean
  docsUrl?: string
  suggestedModels: ProviderModel[]
  help: string
}

export const PROVIDER_TEMPLATES: ProviderTemplate[] = [
  {
    kind: 'dashscope',
    name: '阿里云百炼（DashScope）',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    requiresApiKey: true,
    docsUrl: 'https://bailian.console.aliyun.com/?apiKey=1#/api-key',
    suggestedModels: [
      { id: 'qwen-plus', label: 'qwen-plus', contextWindow: 131072, supportsToolCalls: true },
      { id: 'qwen-max', label: 'qwen-max', contextWindow: 32768, supportsToolCalls: true },
      { id: 'qwen-turbo', label: 'qwen-turbo', contextWindow: 1000000, supportsToolCalls: true },
    ],
    help: '在百炼控制台创建 API Key，模型名直接使用通义千问模型 ID。',
  },
  {
    kind: 'volcengine',
    name: '火山方舟（Ark）',
    baseURL: 'https://ark.cn-beijing.volces.com/api/v3',
    requiresApiKey: true,
    docsUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    suggestedModels: [
      { id: 'ep-xxxxxxxxxxxx', label: '推理接入点 ID（ep-xxx）', supportsToolCalls: true },
    ],
    help: '在火山方舟创建在线推理接入点，模型名填写接入点 ID（ep- 开头），或使用模型 ID。',
  },
  {
    kind: 'deepseek',
    name: 'DeepSeek',
    baseURL: 'https://api.deepseek.com/v1',
    requiresApiKey: true,
    docsUrl: 'https://platform.deepseek.com/api_keys',
    suggestedModels: [
      { id: 'deepseek-chat', label: 'deepseek-chat（V3）', contextWindow: 65536, supportsToolCalls: true },
      { id: 'deepseek-reasoner', label: 'deepseek-reasoner（R1 推理）', contextWindow: 65536 },
    ],
    help: '在 DeepSeek 开放平台创建 API Key；reasoner 为推理模型。',
  },
  {
    kind: 'ollama',
    name: '本地 Ollama',
    baseURL: 'http://127.0.0.1:11434/v1',
    requiresApiKey: false,
    docsUrl: 'https://ollama.com/download',
    suggestedModels: [
      { id: 'qwen2.5:7b-instruct', label: 'qwen2.5:7b-instruct', supportsToolCalls: true },
    ],
    help: '本机安装并启动 Ollama（ollama pull 拉取模型），无需 API Key。',
  },
  {
    kind: 'gateway',
    name: '自托管网关（AI Mate Gateway）',
    baseURL: 'http://127.0.0.1:8080/v1',
    requiresApiKey: false,
    docsUrl: '',
    suggestedModels: [
      { id: 'qwen-plus', label: '网关上配置的模型别名', supportsToolCalls: true },
    ],
    help: '指向自行部署的 AI Mate 模型网关；若网关启用了静态 Key 则填写，否则留空。',
  },
  {
    kind: 'openai-compatible',
    name: '自定义 OpenAI 兼容端点',
    baseURL: 'https://example.com/v1',
    requiresApiKey: false,
    docsUrl: '',
    suggestedModels: [],
    help: '任意兼容 OpenAI Chat Completions 协议的服务，自行填写地址、Key 与模型名。',
  },
]

export function templateFor(kind: ProviderKind): ProviderTemplate {
  return PROVIDER_TEMPLATES.find((item) => item.kind === kind) ?? PROVIDER_TEMPLATES[PROVIDER_TEMPLATES.length - 1]
}

/** 该 provider 是否可以无 Key 调用（本地回环或 Ollama）。 */
export function isKeylessAllowed(kind: ProviderKind, baseURL: string): boolean {
  if (kind === 'ollama') return true
  return /^(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//.test(baseURL.trim())
}
