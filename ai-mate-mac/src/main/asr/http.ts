/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

/** ASR HTTP 公共工具：统一超时、端点拼接与错误信息提取。 */

export function joinEndpoint(baseURL: string, path: string): string {
  const base = baseURL.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(base)) throw new Error('语音识别服务地址需以 http:// 或 https:// 开头')
  if (base.endsWith(path)) return base
  return `${base}${path.startsWith('/') ? '' : '/'}${path}`
}

export function wsEndpoint(baseURL: string): string {
  const base = baseURL.trim()
  if (!/^wss?:\/\//i.test(base)) throw new Error('讯飞语音识别地址需以 wss:// 开头')
  return base
}

export async function asrFetch(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('语音识别请求超时')), Math.max(5000, timeoutMs))
  try {
    return await fetcher(url, { ...init, signal: controller.signal })
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw new Error('语音识别请求超时，请检查网络或调大超时时间')
    throw new Error(`无法连接语音识别服务：${error instanceof Error ? error.message : String(error)}`)
  } finally {
    clearTimeout(timer)
  }
}

export async function responseError(response: Response): Promise<Error> {
  let detail = ''
  try {
    const text = await response.text()
    try {
      const body = JSON.parse(text) as Record<string, unknown>
      const nested = (body.error as Record<string, unknown> | undefined)?.message
      detail = String(body.message || body.msg || nested || '')
    } catch {
      detail = text.slice(0, 500)
    }
  } catch {
    // 读取响应体失败时回退到状态码。
  }
  const hint = response.status === 401 || response.status === 403
    ? '鉴权失败，请检查 API Key / AppID / Secret'
    : /unsupported model/i.test(detail)
      ? '模型名不受支持，通义千问请填 qwen-audio-3.1-asr-flash 或 qwen3-asr-flash'
      : ''
  return new Error(`语音识别服务返回 ${response.status}${hint ? `（${hint}）` : ''}${detail ? `：${detail}` : ''}`)
}

export async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text()
  try {
    return JSON.parse(text) as T
  } catch {
    throw new Error(`语音识别服务返回了无法解析的数据：${text.slice(0, 300)}`)
  }
}
