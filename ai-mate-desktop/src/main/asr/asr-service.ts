/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type {
  AsrProviderDraft,
  AsrProviderKind,
  AsrProviderProfile,
  AsrTestResult,
  AsrTranscript,
} from '../../shared/asr-types'
import { asrTemplateFor } from '../../shared/asr-types'
import { AsrStore } from './asr-store'
import { buildSilenceWav, wavDurationSeconds } from './audio'
import { transcribeDashScope } from './adapters/dashscope'
import { transcribeLocalHttp, probeLocalHttp } from './adapters/local-http'
import { transcribeOpenAiCompatible } from './adapters/openai'
import { transcribeVolcengine } from './adapters/volcengine'
import { transcribeXfyun } from './adapters/xfyun'
import type { AsrAdapter, AsrSecret } from './types'

function adapterFor(kind: AsrProviderKind): AsrAdapter {
  switch (kind) {
    case 'dashscope': return { transcribe: transcribeDashScope }
    case 'volcengine': return { transcribe: transcribeVolcengine }
    case 'xfyun': return { transcribe: transcribeXfyun }
    case 'openai-compatible': return { transcribe: transcribeOpenAiCompatible }
    case 'local-http': return { transcribe: transcribeLocalHttp }
  }
}

export interface AsrRunOptions {
  providerId?: string
  fileName?: string
  mimeType?: string
  signal?: AbortSignal
}

export class AsrService {
  constructor(private readonly store: AsrStore) {}

  list(): AsrProviderProfile[] {
    return this.store.list()
  }

  hasUsableProvider(): boolean {
    return Boolean(this.store.active())
  }

  async transcribe(audio: Buffer, options: AsrRunOptions = {}): Promise<AsrTranscript> {
    const resolved = options.providerId
      ? (() => {
        const profile = this.store.get(options.providerId!)
        if (!profile) throw new Error('语音识别服务不存在或已删除')
        return { profile, secret: this.store.resolveSecret(profile.id) }
      })()
      : this.store.resolveActive()
    if (!resolved) throw new Error('尚未配置语音识别服务，请先在「设置 → 语音识别」中添加 ASR 服务')
    if (!resolved.profile.enabled) throw new Error('当前语音识别服务已停用，请到设置中启用或切换到其他服务')
    return adapterFor(resolved.profile.kind).transcribe(resolved.profile, resolved.secret, {
      audio,
      fileName: options.fileName || 'audio.wav',
      mimeType: options.mimeType || 'audio/wav',
      signal: options.signal,
    })
  }

  async test(input: AsrProviderDraft & { id?: string }): Promise<AsrTestResult> {
    const template = asrTemplateFor(input.kind)
    const stored = input.id ? this.store.get(input.id) : undefined
    const secret: AsrSecret = input.id
      ? (() => {
        const existing = this.store.resolveSecret(input.id!)
        return {
          apiKey: input.apiKey?.trim() || existing.apiKey,
          apiSecret: input.apiSecret?.trim() || existing.apiSecret,
        }
      })()
      : { apiKey: input.apiKey?.trim(), apiSecret: input.apiSecret?.trim() }
    const profile: AsrProviderProfile = {
      id: input.id || 'asr-test',
      name: input.name?.trim() || template.name,
      kind: input.kind,
      baseURL: input.baseURL?.trim() || template.baseURL,
      model: input.model?.trim() || template.model,
      language: input.language?.trim() || template.language,
      appId: input.appId?.trim() || stored?.appId,
      resourceId: input.resourceId?.trim() || stored?.resourceId || (input.kind === 'volcengine' ? 'volc.bigasr.auc_turbo' : undefined),
      hasApiKey: Boolean(secret.apiKey),
      hasApiSecret: Boolean(secret.apiSecret),
      enabled: true,
      timeoutSeconds: Math.max(30, Math.min(300, Number(input.timeoutSeconds) || 90)),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    const started = Date.now()
    if (profile.kind === 'local-http') {
      await probeLocalHttp(profile)
      return {
        success: true,
        message: '本地 ASR 服务健康检查通过',
        provider: profile.name,
        model: profile.model,
        latency: Date.now() - started,
      }
    }
    // 用 1.2 秒静音样本验证端点与鉴权；不发送任何用户音频，也不产生真实转写内容。
    // 百炼原生 ASR 对静音会返回 400 / ASR_RESPONSE_HAVE_NO_WORDS，这恰好说明鉴权与端点正常。
    const silence = buildSilenceWav(1.2)
    let transcript: AsrTranscript
    try {
      transcript = await adapterFor(profile.kind).transcribe(profile, secret, {
        audio: silence,
        fileName: 'silence.wav',
        mimeType: 'audio/wav',
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/没有识别到有效语音|ASR_RESPONSE_HAVE_NO_WORDS|no speech|no words/i.test(message)) {
        return {
          success: true,
          message: '鉴权与端点正常（静音样本未产生文本）',
          provider: profile.name,
          model: profile.model,
          latency: Date.now() - started,
        }
      }
      throw error
    }
    return {
      success: true,
      message: transcript.text ? '连接正常，已返回识别结果' : '鉴权与端点正常（静音样本未产生文本）',
      provider: profile.name,
      model: profile.model,
      latency: Date.now() - started,
      sampleText: transcript.text.slice(0, 200),
    }
  }

  durationOf(audio: Buffer): number {
    try { return wavDurationSeconds(audio) } catch { return 0 }
  }
}
