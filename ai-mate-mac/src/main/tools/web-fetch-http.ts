/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net, { type LookupFunction } from 'node:net'

export interface WebFetchHttpOptions {
  timeout: number
  user_agent: string
  max_content_length: number
  allow_local_urls: boolean
}

export interface RemoteResponse {
  url: string
  status: number
  headers: http.IncomingHttpHeaders
  body: Buffer
}

export class WebFetchError extends Error {
  constructor(message: string, readonly status = 0) { super(message) }
}

function privateIPv4(address: string): boolean {
  const parts = address.split('.').map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true
  const [a, b, c] = parts
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && (c === 0 || c === 2))
    || (a === 198 && (b === 18 || b === 19 || b === 51))
    || (a === 203 && b === 0 && c === 113)
}

export function isLocalAddress(address: string): boolean {
  const normalized = address.toLowerCase().split('%')[0]
  if (net.isIPv4(normalized)) return privateIPv4(normalized)
  if (!net.isIPv6(normalized)) return true
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice(7)
    if (net.isIPv4(mapped)) return privateIPv4(mapped)
  }
  if (normalized === '::' || normalized === '::1' || normalized.startsWith('2001:db8:')) return true
  const first = Number.parseInt(normalized.split(':')[0] || '0', 16)
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00
}

export function normalizeWebUrl(input: string): URL {
  let parsed: URL
  try { parsed = new URL(input) } catch { throw new WebFetchError('URL 格式无效，请提供完整的 http:// 或 https:// 地址') }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new WebFetchError('仅支持 http:// 和 https:// 网页地址')
  if (parsed.username || parsed.password) throw new WebFetchError('URL 中不允许携带用户名或密码')
  parsed.hash = ''
  return parsed
}

async function addressesFor(hostname: string, allowLocal: boolean): Promise<dns.LookupAddress[]> {
  let addresses: dns.LookupAddress[]
  try { addresses = await dns.promises.lookup(hostname, { all: true, verbatim: true }) }
  catch { throw new WebFetchError('无法解析网页地址，请检查域名或网络连接') }
  if (!allowLocal && addresses.some((entry) => isLocalAddress(entry.address))) throw new WebFetchError('已阻止访问内网、回环或保留地址；如确需访问，请显式开启 allow_local_urls')
  if (!addresses.length) throw new WebFetchError('网页地址没有可用的 IP 地址')
  return addresses
}

async function requestOnce(input: URL, options: WebFetchHttpOptions): Promise<RemoteResponse> {
  const addresses = await addressesFor(input.hostname, options.allow_local_urls)
  return new Promise((resolve, reject) => {
    const lookup: LookupFunction = (_hostname, lookupOptions, callback) => {
      if (lookupOptions.all) callback(null, addresses)
      else callback(null, addresses[0].address, addresses[0].family)
    }
    let settled = false
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      reject(error)
    }
    const transport = input.protocol === 'https:' ? https : http
    const request = transport.request({
      protocol: input.protocol,
      hostname: input.hostname,
      port: input.port || undefined,
      path: `${input.pathname}${input.search}`,
      method: 'GET',
      lookup,
      headers: {
        'User-Agent': options.user_agent,
        Accept: 'text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.5',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.7',
        'Cache-Control': 'no-cache',
      },
    }, (response) => {
      const status = response.statusCode || 0
      const declared = Number(response.headers['content-length'] || 0)
      if (declared > options.max_content_length) {
        response.destroy()
        request.destroy()
        fail(new WebFetchError(`页面超过 ${options.max_content_length} 字节下载限制`, status))
        return
      }
      const chunks: Buffer[] = []
      let size = 0
      response.on('data', (chunk: Buffer) => {
        if (settled) return
        size += chunk.length
        if (size > options.max_content_length) {
          response.destroy()
          request.destroy()
          fail(new WebFetchError(`页面超过 ${options.max_content_length} 字节下载限制`, status))
        } else chunks.push(chunk)
      })
      response.on('end', () => {
        if (settled) return
        settled = true
        resolve({ url: input.toString(), status, headers: response.headers, body: Buffer.concat(chunks) })
      })
      response.on('error', fail)
    })
    request.setTimeout(options.timeout, () => request.destroy(new WebFetchError(`请求超过 ${options.timeout}ms 超时限制`)))
    request.on('error', fail)
    request.end()
  })
}

function retryable(error: unknown): boolean {
  const message = error instanceof Error ? `${error.message} ${String((error as NodeJS.ErrnoException).code || '')}` : String(error)
  return !/证书|内网|URL|地址|限制|重定向|CERT|SELF_SIGNED|UNABLE_TO|DEPTH_ZERO/i.test(message)
}

export async function downloadWebContent(start: URL, options: WebFetchHttpOptions): Promise<RemoteResponse> {
  let lastError: unknown
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let current = start
    try {
      for (let redirect = 0; redirect <= 5; redirect += 1) {
        const response = await requestOnce(current, options)
        if (![301, 302, 303, 307, 308].includes(response.status)) {
          if ((response.status === 429 || response.status >= 500) && attempt < 2) break
          return response
        }
        const location = response.headers.location
        if (!location) return response
        current = normalizeWebUrl(new URL(location, current).toString())
        if (redirect === 5) throw new WebFetchError('网页重定向次数过多，已停止抓取')
      }
    } catch (error) {
      lastError = error
      if (attempt === 2 || !retryable(error)) throw error
    }
    await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)))
  }
  throw lastError || new WebFetchError('远程服务暂时不可用，已自动重试')
}
