/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { createHmac } from 'node:crypto'
import type { AsrProviderProfile, AsrTranscript } from '../../../shared/asr-types'
import { decodeWavMono16 } from '../audio'
import { wsEndpoint } from '../http'
import { normalizeTranscript, type AsrRunInput, type AsrSecret } from '../types'

interface XfyunWord {
  cw?: Array<{ w?: string }>
}

interface XfyunResult {
  sn?: number
  ls?: boolean
  bg?: number
  ed?: number
  pgs?: 'apd' | 'rpl' | string
  rg?: [number, number]
  ws?: XfyunWord[]
}

interface XfyunFrame {
  code?: number
  message?: string
  sid?: string
  data?: { status?: number; result?: XfyunResult }
}

/** 讯飞鉴权：hmac-sha256(host + date + request-line)，结果放入 authorization 查询参数。 */
export function buildXfyunAuthUrl(baseURL: string, apiKey: string, apiSecret: string, date = new Date()): string {
  const url = new URL(wsEndpoint(baseURL))
  const host = url.host
  const dateText = date.toUTCString()
  const requestLine = `GET ${url.pathname} HTTP/1.1`
  const origin = `host: ${host}\ndate: ${dateText}\n${requestLine}`
  const signature = createHmac('sha256', apiSecret).update(origin).digest('base64')
  const authorization = Buffer.from(
    `api_key="${apiKey}", algorithm="hmac-sha256", headers="host date request-line", signature="${signature}"`,
  ).toString('base64')
  url.searchParams.set('authorization', authorization)
  url.searchParams.set('date', dateText)
  url.searchParams.set('host', host)
  return url.toString()
}

/** 从一帧结果中提取当前句子的文字。 */
export function frameText(result: XfyunResult | undefined): string {
  if (!result?.ws) return ''
  return result.ws.map((word) => (word.cw || []).map((item) => item.w || '').join('')).join('')
}

const FRAME_BYTES = 1280 // 16kHz * 16bit * 40ms
const MAX_SEND_BUFFER = 4 * 1024 * 1024

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 讯飞语音听写（iat）WebSocket 适配器。
 * 输入统一重采样到 16kHz 单声道，按 40ms 分帧发送；支持 wpgs 动态修正。
 */
export async function transcribeXfyun(
  profile: AsrProviderProfile,
  secret: AsrSecret,
  input: AsrRunInput,
): Promise<AsrTranscript> {
  if (!profile.appId) throw new Error('讯飞 ASR 需要 AppID')
  if (!secret.apiKey || !secret.apiSecret) throw new Error('讯飞 ASR 需要 APIKey 与 APISecret')
  const WebSocketImpl = (globalThis as unknown as { WebSocket?: typeof WebSocket }).WebSocket
  if (!WebSocketImpl) throw new Error('当前运行环境不支持 WebSocket，无法使用讯飞 ASR')

  const decoded = decodeWavMono16(input.audio, 16000)
  const bytes = Buffer.from(decoded.samples.buffer, decoded.samples.byteOffset, decoded.samples.byteLength)
  const url = buildXfyunAuthUrl(profile.baseURL, secret.apiKey, secret.apiSecret)
  const language = profile.language || 'zh_cn'
  const business = {
    language,
    domain: 'iat',
    accent: 'mandarin',
    vad_eos: 10000,
    dwa: 'wpgs',
    ptt: 1,
  }

  return new Promise<AsrTranscript>((resolve, reject) => {
    const socket = new WebSocketImpl(url)
    const sentences = new Map<number, string>()
    let settled = false
    let startedAt = 0
    let endedAt = 0
    const timeoutSeconds = Math.max(profile.timeoutSeconds || 300, 300)
    const timer = setTimeout(() => {
      finish(new Error('讯飞语音识别超时，请检查网络或缩短音频'))
    }, timeoutSeconds * 1000)

    const cleanup = () => {
      if (timer) clearTimeout(timer)
      input.signal?.removeEventListener('abort', onAbort)
      try { socket.close() } catch { /* 已关闭 */ }
    }
    const finish = (error: Error | null, text?: string) => {
      if (settled) return
      settled = true
      cleanup()
      if (error) { reject(error); return }
      const content = (text || [...sentences.entries()].sort((a, b) => a[0] - b[0]).map((entry) => entry[1]).join('')).trim()
      try {
        resolve(normalizeTranscript({
          provider: profile.name,
          model: profile.model || 'iat',
          durationSeconds: decoded.durationSeconds,
          text: content,
          segments: content
            ? [{ speakerLabel: '发言人1', startMs: startedAt, endMs: Math.max(startedAt + 1000, endedAt), content }]
            : [],
        }))
      } catch (normalizeError) {
        reject(normalizeError)
      }
    }
    const onAbort = () => finish(new Error('语音识别已取消'))
    input.signal?.addEventListener('abort', onAbort, { once: true })
    if (input.signal?.aborted) { onAbort(); return }

    socket.addEventListener('error', () => finish(new Error('讯飞语音识别连接失败，请检查网络或服务地址')))
    socket.addEventListener('close', () => {
      if (!settled) finish(new Error('讯飞语音识别连接被提前关闭'))
    })
    socket.addEventListener('message', (event) => {
      let frame: XfyunFrame
      try {
        frame = JSON.parse(String((event as MessageEvent).data)) as XfyunFrame
      } catch {
        finish(new Error('讯飞语音识别返回了无法解析的数据'))
        return
      }
      if (frame.code !== undefined && frame.code !== 0) {
        finish(new Error(`讯飞语音识别失败（${frame.code}）：${frame.message || '未知错误'}`))
        return
      }
      const result = frame.data?.result
      if (result) {
        const text = frameText(result)
        const sn = Number(result.sn) || sentences.size + 1
        if (result.pgs === 'rpl' && Array.isArray(result.rg)) {
          for (let index = result.rg[0]; index <= result.rg[1]; index += 1) sentences.delete(index)
          if (text) sentences.set(sn, text)
        } else if (text) {
          sentences.set(sn, result.pgs === 'apd' ? `${sentences.get(sn) || ''}${text}` : text)
        }
        if (typeof result.bg === 'number') startedAt = Math.min(startedAt || Number.MAX_SAFE_INTEGER, result.bg * 10)
        if (typeof result.ed === 'number') endedAt = Math.max(endedAt, result.ed * 10)
      }
      if (frame.data?.status === 2) finish(null)
    })
    socket.addEventListener('open', () => {
      void (async () => {
        const send = (status: number, chunk: Buffer) => new Promise<void>((done, fail) => {
          if (settled) { done(); return }
          try {
            socket.send(JSON.stringify({
              common: { app_id: profile.appId },
              business,
              data: {
                status,
                format: 'audio/L16;rate=16000',
                encoding: 'raw',
                audio: chunk.toString('base64'),
              },
            }))
            done()
          } catch (error) { fail(error) }
        })
        try {
          let offset = 0
          let frames = 0
          while (offset < bytes.length) {
            if (settled) return
            const end = Math.min(bytes.length, offset + FRAME_BYTES)
            await send(offset === 0 ? 0 : 1, bytes.subarray(offset, end))
            offset = end
            frames += 1
            if (socket.bufferedAmount > MAX_SEND_BUFFER) await wait(10)
            else if (frames % 50 === 0) await wait(1)
          }
          await send(2, Buffer.alloc(0))
        } catch (error) {
          finish(error instanceof Error ? error : new Error(String(error)))
        }
      })()
    })
  })
}
