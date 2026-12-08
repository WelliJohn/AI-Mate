/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import path from 'node:path'
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib'
import * as cheerio from 'cheerio'
import TurndownService from 'turndown'
import { PDFParse } from 'pdf-parse'
import { downloadWebContent, normalizeWebUrl, WebFetchError } from './web-fetch-http'

const defaultUserAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 AI-Mate/3.0'
const maxMarkdownLength = 100000

export interface WebFetchOptions {
  url: string
  timeout?: number
  user_agent?: string
  max_content_length?: number
  allow_local_urls?: boolean
}

export interface WebFetchResult {
  title: string
  url: string
  content: string
  status_code: number
  warning?: string
}

function boundedInteger(value: unknown, fallback: number, minimum: number, maximum: number): number {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? Math.min(maximum, Math.max(minimum, Math.trunc(numeric))) : fallback
}

function decompress(body: Buffer, encoding: string): Buffer {
  if (encoding.includes('gzip')) return gunzipSync(body)
  if (encoding.includes('deflate')) return inflateSync(body)
  if (encoding.includes('br')) return brotliDecompressSync(body)
  return body
}

function decodeText(body: Buffer, contentType: string): string {
  const charset = contentType.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] || 'utf-8'
  try { return new TextDecoder(charset).decode(body) } catch { return body.toString('utf8') }
}

function cleanMarkdown(value: string): string {
  return value.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/^- {2,}/gm, '- ').replace(/\n{3,}/g, '\n\n').trim()
}

export function htmlToMarkdown(html: string): { title: string; content: string } {
  const $ = cheerio.load(html)
  const title = $('meta[property="og:title"]').attr('content')?.trim() || $('title').first().text().trim() || $('h1').first().text().trim()
  $('script,style,noscript,nav,aside,footer,form,iframe,button,svg,canvas,[hidden],[aria-hidden="true"]').remove()
  $('[class*="advert"],[id*="advert"],[class*="sponsor"],[id*="sponsor"],[class~="sidebar"],[id~="sidebar"],[class~="cookie"],[id~="cookie"]').remove()
  $('[style*="display:none"],[style*="display: none"]').remove()
  $('a[href^="javascript:"]').remove()
  const root = $('article').first().length ? $('article').first() : $('main').first().length ? $('main').first() : $('body').first()
  const source = root.length ? root.html() || '' : $.html()
  const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' })
  return { title, content: cleanMarkdown(turndown.turndown(source)) }
}

async function pdfToMarkdown(body: Buffer): Promise<string> {
  const parser = new PDFParse({ data: body })
  try {
    const result = await parser.getText({ first: 200, lineEnforce: true, cellSeparator: '\t', pageJoiner: '' })
    return cleanMarkdown(result.pages.map((page) => `--- 第 ${page.num} 页 / 共 ${result.total || result.pages.length} 页 ---\n${page.text.trim()}`).join('\n\n'))
  } finally {
    await parser.destroy()
  }
}

function friendlyError(error: unknown): { warning: string; status: number } {
  const message = error instanceof Error ? error.message : String(error)
  const status = error instanceof WebFetchError ? error.status : 0
  if (/超时|timed out|timeout|ETIMEDOUT/i.test(message)) return { status, warning: '网页请求超时，请稍后重试或适当增大 timeout' }
  if (/证书|CERT|SELF_SIGNED|UNABLE_TO|DEPTH_ZERO/i.test(message)) return { status, warning: '网页证书校验失败，已阻止访问；请检查站点证书或企业代理配置' }
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|无法解析|网络连接|ECONNRESET/i.test(message)) return { status, warning: '无法连接网页服务器，请检查网址和网络后重试' }
  return { status, warning: message || '网页抓取失败，请稍后重试' }
}

function titleForUrl(url: string): string {
  try {
    const parsed = new URL(url)
    return decodeURIComponent(path.basename(parsed.pathname) || parsed.hostname)
  } catch { return url }
}

export async function webFetch(options: WebFetchOptions): Promise<WebFetchResult> {
  const source = String(options.url || '').trim()
  let finalUrl = source
  try {
    const settings = {
      timeout: boundedInteger(options.timeout, 20000, 100, 120000),
      user_agent: String(options.user_agent || '').trim().slice(0, 300) || defaultUserAgent,
      max_content_length: boundedInteger(options.max_content_length, 5 * 1024 * 1024, 1024, 20 * 1024 * 1024),
      allow_local_urls: options.allow_local_urls === true,
    }
    const response = await downloadWebContent(normalizeWebUrl(source), settings)
    finalUrl = response.url
    if (response.status === 404) return { title: titleForUrl(finalUrl), url: finalUrl, content: '', status_code: 404, warning: '网页不存在或已失效（HTTP 404）' }
    if (response.status < 200 || response.status >= 300) return { title: titleForUrl(finalUrl), url: finalUrl, content: '', status_code: response.status, warning: response.status >= 500 ? `远程服务暂时不可用（HTTP ${response.status}），已自动重试` : `网页请求失败（HTTP ${response.status}）` }
    const contentType = String(response.headers['content-type'] || '').toLowerCase()
    const body = decompress(response.body, String(response.headers['content-encoding'] || '').toLowerCase())
    const isPdf = contentType.includes('application/pdf') || /\.pdf(?:$|\?)/i.test(finalUrl) || body.subarray(0, 4).toString() === '%PDF'
    let title = titleForUrl(finalUrl)
    let content = ''
    if (isPdf) content = await pdfToMarkdown(body)
    else if (contentType.includes('html') || /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(body.subarray(0, 1000).toString('utf8'))) {
      const parsed = htmlToMarkdown(decodeText(body, contentType))
      title = parsed.title || title
      content = parsed.content
    } else if (contentType.startsWith('text/') || contentType.includes('json') || contentType.includes('xml') || !contentType) content = cleanMarkdown(decodeText(body, contentType))
    else throw new WebFetchError(`暂不支持 ${contentType || '该'} 内容类型，仅支持网页、文本和 PDF`)
    const warning = content.length > maxMarkdownLength ? '内容较长，已按模型上下文限制截断' : undefined
    return { title, url: finalUrl, content: content.slice(0, maxMarkdownLength), status_code: response.status, ...(warning ? { warning } : {}) }
  } catch (error) {
    const friendly = friendlyError(error)
    return { title: titleForUrl(finalUrl), url: finalUrl, content: '', status_code: friendly.status, warning: friendly.warning }
  }
}
