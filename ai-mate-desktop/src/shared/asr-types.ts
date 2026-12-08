/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

/**
 * 语音识别（ASR）服务注册表共享类型。
 *
 * 设计目标：与模型服务 Provider 一样，把「用哪家 ASR」做成客户端可配置的注册表，
 * 用户可以同时保存通义千问、火山、讯飞和任意 OpenAI 兼容 / 自托管服务，并随时切换。
 * 明文密钥只在表单提交时经 IPC 传入主进程，随后交给系统密钥箱加密保存。
 */

export type AsrProviderKind = 'dashscope' | 'volcengine' | 'xfyun' | 'openai-compatible' | 'local-http'

export interface AsrProviderProfile {
  id: string
  name: string
  kind: AsrProviderKind
  /** 服务根地址；不同适配器会在此基础上拼接自己的端点。 */
  baseURL: string
  /** 模型名 / 引擎名。 */
  model: string
  /** 识别语种提示：zh / en / auto 等，具体取值由适配器解释。 */
  language: string
  /** 火山 / 讯飞需要的 AppID；不是秘密，可明文持久化。 */
  appId?: string
  /** 火山资源 ID（如 volc.bigasr.auc_turbo），决定计费与接口能力。 */
  resourceId?: string
  /** 是否保存了 API Key（火山为 Access Token）。 */
  hasApiKey: boolean
  /** 是否保存了 API Secret（目前仅讯飞使用）。 */
  hasApiSecret: boolean
  /** 密文存在但无法解密，提示用户重新填写。由主进程运行时计算，不落盘。 */
  keyInvalid?: boolean
  enabled: boolean
  timeoutSeconds: number
  createdAt: number
  updatedAt: number
}

export interface AsrProviderDraft {
  id?: string
  name: string
  kind: AsrProviderKind
  baseURL: string
  model?: string
  language?: string
  appId?: string
  resourceId?: string
  /** 明文密钥，仅本次 IPC 使用。空串表示保持不变。 */
  apiKey?: string
  /** 明文 Secret，仅本次 IPC 使用。空串表示保持不变。 */
  apiSecret?: string
  clearApiKey?: boolean
  clearApiSecret?: boolean
  enabled?: boolean
  timeoutSeconds?: number
}

export interface AsrProviderTemplate {
  kind: AsrProviderKind
  name: string
  baseURL: string
  model: string
  /** 该服务固定可用的模型名；存在时表单渲染为下拉，避免手填错模型名。 */
  models?: string[]
  language: string
  requiresApiKey: boolean
  requiresAppId: boolean
  requiresApiSecret: boolean
  requiresResourceId: boolean
  docsUrl?: string
  help: string
}

export interface AsrTestResult {
  success: boolean
  message: string
  provider: string
  model: string
  latency: number
  sampleText?: string
}

/** 统一后的识别分段：毫秒时间戳 + 发言人标签。 */
export interface AsrSegment {
  speakerLabel: string
  startMs: number
  endMs: number
  content: string
}

export interface AsrTranscript {
  /** 纯文本全文。 */
  text: string
  segments: AsrSegment[]
  durationSeconds: number
  speakerCount: number
  /** 实际执行识别的服务名称（用于会议记录展示）。 */
  provider: string
  model: string
}

export const ASR_TEMPLATES: AsrProviderTemplate[] = [
  {
    kind: 'dashscope',
    name: '通义千问 ASR（阿里云百炼）',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-audio-3.1-asr-flash',
    models: ['qwen-audio-3.1-asr-flash', 'qwen3-asr-flash'],
    language: 'zh',
    requiresApiKey: true,
    requiresAppId: false,
    requiresApiSecret: false,
    requiresResourceId: false,
    docsUrl: 'https://bailian.console.aliyun.com/?apiKey=1#/api-key',
    help: '在百炼控制台创建 API Key。qwen-audio-3.1-asr-flash 走百炼原生同步接口（支持说话人分离），qwen3-asr-flash 走 OpenAI 兼容接口；单段音频建议不超过 5 分钟，客户端会自动切段后拼接。',
  },
  {
    kind: 'volcengine',
    name: '火山引擎 ASR（豆包语音）',
    baseURL: 'https://openspeech.bytedance.com',
    model: 'bigmodel',
    language: 'zh-CN',
    requiresApiKey: true,
    requiresAppId: true,
    requiresApiSecret: false,
    requiresResourceId: true,
    docsUrl: 'https://console.volcengine.com/speech/service/10039',
    help: '填写语音控制台的 AppID、Access Token；极速版资源 ID 为 volc.bigasr.auc_turbo，标准版为 volc.bigasr.auc。客户端使用录音文件极速识别接口，单次支持 2 小时 / 100MB。',
  },
  {
    kind: 'xfyun',
    name: '讯飞开放平台 ASR（语音听写）',
    baseURL: 'wss://iat-api.xfyun.cn/v2/iat',
    model: 'iat',
    language: 'zh_cn',
    requiresApiKey: true,
    requiresAppId: true,
    requiresApiSecret: true,
    requiresResourceId: false,
    docsUrl: 'https://console.xfyun.cn/services/iat',
    help: '填写控制台的 AppID、APIKey、APISecret。语音听写适合语音输入和 30 分钟内的录音；超长会议建议使用火山或通义。',
  },
  {
    kind: 'openai-compatible',
    name: 'OpenAI 兼容 / 自托管 Whisper',
    baseURL: 'https://api.openai.com/v1',
    model: 'whisper-1',
    language: 'zh',
    requiresApiKey: true,
    requiresAppId: false,
    requiresApiSecret: false,
    requiresResourceId: false,
    docsUrl: 'https://platform.openai.com/docs/guides/speech-to-text',
    help: '适用于 OpenAI、Groq、faster-whisper / whisper.cpp 等提供 POST /audio/transcriptions 的服务。若服务端支持 verbose_json，会自动读取句级时间戳。',
  },
  {
    kind: 'local-http',
    name: '本地 ASR 服务（sherpa-onnx）',
    baseURL: 'http://127.0.0.1:8000',
    model: 'sherpa-onnx',
    language: 'zh',
    requiresApiKey: false,
    requiresAppId: false,
    requiresApiSecret: false,
    requiresResourceId: false,
    help: '对接 deploy/asr/server.py 的 POST /transcribe 接口：返回 segments（含发言人 / 时间戳）时自动保留。完全离线，无需 API Key。',
  },
]

export function asrTemplateFor(kind: AsrProviderKind): AsrProviderTemplate {
  return ASR_TEMPLATES.find((template) => template.kind === kind) || ASR_TEMPLATES[0]
}

/** 本机 / 回环地址允许免 Key，方便离线自托管。 */
export function asrKeyOptional(kind: AsrProviderKind, baseURL: string): boolean {
  if (kind === 'local-http') return true
  return /^(?:https?|wss?):\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(baseURL.trim())
}

export function asrKindLabel(kind: AsrProviderKind): string {
  return asrTemplateFor(kind).name
}
