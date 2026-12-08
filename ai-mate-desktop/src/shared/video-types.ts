/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

/**
 * 文生视频共享类型。
 *
 * 与 ASR 一样，把「用哪家视频模型」做成可配置注册表：用户可以同时保存
 * 通义万相（阿里云百炼）与火山方舟 Seedance，并随时切换。明文 Key 只在
 * 表单提交时经 IPC 传入主进程，随后交给系统密钥箱加密保存。
 */

export type VideoProviderKind = 'dashscope-wan' | 'volcengine-seedance'

export interface VideoProviderProfile {
  id: string
  name: string
  kind: VideoProviderKind
  /** 服务根地址；适配器会在此基础上拼接创建 / 查询任务的端点。 */
  baseURL: string
  model: string
  /** 是否保存了 API Key。 */
  hasApiKey: boolean
  /** 密文存在但无法解密，提示用户重新填写。由主进程运行时计算，不落盘。 */
  keyInvalid?: boolean
  enabled: boolean
  timeoutSeconds: number
  createdAt: number
  updatedAt: number
}

export interface VideoProviderDraft {
  id?: string
  name: string
  kind: VideoProviderKind
  baseURL: string
  model?: string
  /** 明文密钥，仅本次 IPC 使用。空串表示保持不变。 */
  apiKey?: string
  clearApiKey?: boolean
  enabled?: boolean
  timeoutSeconds?: number
}

export interface VideoProviderTemplate {
  kind: VideoProviderKind
  name: string
  baseURL: string
  model: string
  /** 该服务固定可用的模型名；存在时表单渲染为下拉，避免手填错模型名。 */
  models?: string[]
  docsUrl?: string
  help: string
}

export interface VideoTestResult {
  success: boolean
  message: string
  provider: string
  model: string
  latency: number
}

export type VideoTaskStatus = 'queued' | 'running' | 'downloading' | 'succeeded' | 'failed' | 'cancelled'

export type VideoAspectRatio = '16:9' | '9:16' | '1:1' | '4:3' | '3:4'

export type VideoResolution = '480P' | '720P' | '1080P'

export interface VideoGenerateInput {
  prompt: string
  negativePrompt?: string
  ratio: VideoAspectRatio
  resolution: VideoResolution
  durationSeconds: number
  /** 是否生成与画面同步的声音。通义万相 2.7 默认自动配音，此开关仅对 Seedance 生效。 */
  generateAudio: boolean
  watermark: boolean
  /** 指定服务；省略时使用当前激活服务。 */
  providerId?: string
}

export interface VideoRecord {
  id: number
  title: string
  prompt: string
  negativePrompt: string
  providerId: string
  providerName: string
  providerKind: VideoProviderKind
  model: string
  ratio: VideoAspectRatio
  resolution: VideoResolution
  durationSeconds: number
  generateAudio: boolean
  watermark: boolean
  status: VideoTaskStatus
  errorMessage: string | null
  /** 厂商侧任务 ID；重启后可据此继续轮询。 */
  providerTaskId: string | null
  /** 厂商返回的临时视频地址，仅用于排障，成功后会下载到本地。 */
  remoteUrl: string | null
  /** 本地文件名（相对 videos 目录）。 */
  fileName: string | null
  fileSize: number
  createTime: string
  updateTime: string
}

export const VIDEO_TEMPLATES: VideoProviderTemplate[] = [
  {
    kind: 'dashscope-wan',
    name: '通义万相（阿里云百炼）',
    baseURL: 'https://dashscope.aliyuncs.com',
    model: 'wan2.7-t2v',
    models: ['wan2.7-t2v', 'wan2.7-t2v-2026-06-12'],
    docsUrl: 'https://bailian.console.aliyun.com/?apiKey=1#/api-key',
    help: '在百炼控制台创建 API Key。通义万相 2.7 文生视频为异步任务：提交后轮询结果并自动下载到本机；支持 720P / 1080P、2～15 秒，并根据画面自动生成匹配的背景音。',
  },
  {
    kind: 'volcengine-seedance',
    name: '火山方舟 Seedance（豆包视频）',
    baseURL: 'https://ark.cn-beijing.volces.com/api/v3',
    model: 'doubao-seedance-2-5-260628',
    models: ['doubao-seedance-2-5-260628', 'doubao-seedance-2-0-260128'],
    docsUrl: 'https://console.volcengine.com/ark',
    help: '在火山方舟控制台创建 API Key，并确认已开通 Seedance 模型。Seedance 2.5 支持 480P / 720P / 1080P 与 4～30 秒，可选生成同步人声与音效；2.0 最长 15 秒。',
  },
]

export function videoTemplateFor(kind: VideoProviderKind): VideoProviderTemplate {
  return VIDEO_TEMPLATES.find((template) => template.kind === kind) || VIDEO_TEMPLATES[0]
}

export function videoKindLabel(kind: VideoProviderKind): string {
  return videoTemplateFor(kind).name
}

/** 处理中的任务需要轮询；成功 / 失败 / 取消为终态。 */
export function videoTaskActive(status: VideoTaskStatus): boolean {
  return status === 'queued' || status === 'running' || status === 'downloading'
}

export function videoStatusLabel(status: VideoTaskStatus): string {
  switch (status) {
    case 'queued': return '排队中'
    case 'running': return '生成中'
    case 'downloading': return '下载中'
    case 'succeeded': return '已完成'
    case 'failed': return '失败'
    case 'cancelled': return '已取消'
  }
}

/** 各模型支持的时长与分辨率，用于表单约束。 */
export function videoLimits(kind: VideoProviderKind, model: string): { minDuration: number; maxDuration: number; resolutions: VideoResolution[] } {
  if (kind === 'dashscope-wan') {
    return { minDuration: 2, maxDuration: 15, resolutions: ['720P', '1080P'] }
  }
  const isV25 = /2-5|2\.5/i.test(model)
  return {
    minDuration: 4,
    maxDuration: isV25 ? 30 : 15,
    resolutions: isV25 ? ['480P', '720P', '1080P'] : ['480P', '720P', '1080P'],
  }
}
