/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { webFetch } from '../src/main/tools/web-fetch'
import { isLocalAddress } from '../src/main/tools/web-fetch-http'
import { executeLocalTool, LOCAL_TOOLS } from '../src/main/tools/local'

const servers = new Set<http.Server>()
afterEach(async () => {
  await Promise.all([...servers].map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
  servers.clear()
})

async function serve(handler: http.RequestListener, run: (url: string) => Promise<void>): Promise<void> {
  const server = http.createServer(handler)
  servers.add(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const port = (server.address() as AddressInfo).port
  await run(`http://127.0.0.1:${port}`)
}

describe('web_fetch', () => {
  it('cleans HTML into Markdown and returns the structured tool result', async () => {
    await serve((request, response) => {
      response.setHeader('Content-Type', 'text/html; charset=utf-8')
      response.end('<html><head><title>示例报告</title><style>body{display:none}</style></head><body><nav>导航菜单</nav><aside>侧边栏</aside><article><h1>正文标题</h1><p>核心结论</p><ul><li>第一项</li></ul><a href="https://example.com">链接</a><div class="advertisement">广告内容</div><script>alert(1)</script></article></body></html>')
    }, async (url) => {
      const result = JSON.parse(await executeLocalTool('web_fetch', { url, allow_local_urls: true }, { workspace: '', roots: [], allowShell: false })) as { title: string; content: string; status_code: number }
      expect(result.title).toBe('示例报告')
      expect(result.status_code).toBe(200)
      expect(result.content).toContain('# 正文标题')
      expect(result.content).toContain('核心结论')
      expect(result.content).toContain('- 第一项')
      expect(result.content).toContain('[链接](https://example.com)')
      expect(result.content).not.toContain('导航菜单')
      expect(result.content).not.toContain('侧边栏')
      expect(result.content).not.toContain('广告内容')
      expect(result.content).not.toContain('alert')
    })
  })

  it('extracts text from an online PDF without shell commands', async () => {
    const pdf = await PDFDocument.create()
    const page = pdf.addPage([500, 700])
    page.drawText('Quarterly revenue 2026', { x: 50, y: 620, size: 16 })
    const body = Buffer.from(await pdf.save())
    await serve((_request, response) => {
      response.setHeader('Content-Type', 'application/pdf')
      response.end(body)
    }, async (url) => {
      const result = await webFetch({ url, allow_local_urls: true })
      expect(result.status_code).toBe(200)
      expect(result.content).toContain('Quarterly revenue 2026')
      expect(result.content).toContain('第 1 页')
    })
  })

  it('blocks loopback and private addresses by default', async () => {
    const result = await webFetch({ url: 'http://127.0.0.1:9/private' })
    expect(result.status_code).toBe(0)
    expect(result.content).toBe('')
    expect(result.warning).toContain('内网')
    expect(isLocalAddress('10.0.0.1')).toBe(true)
    expect(isLocalAddress('172.16.0.1')).toBe(true)
    expect(isLocalAddress('192.168.1.1')).toBe(true)
    expect(isLocalAddress('::1')).toBe(true)
    expect(isLocalAddress('8.8.8.8')).toBe(false)
  })

  it('returns a friendly 404 without retrying or exposing a stack', async () => {
    let requests = 0
    await serve((_request, response) => {
      requests += 1
      response.statusCode = 404
      response.end('missing')
    }, async (url) => {
      const result = await webFetch({ url, allow_local_urls: true })
      expect(result.status_code).toBe(404)
      expect(result.warning).toContain('HTTP 404')
      expect(result.warning).not.toContain('Error:')
      expect(requests).toBe(1)
    })
  })

  it('retries temporary server failures and follows redirects', async () => {
    let requests = 0
    await serve((request, response) => {
      requests += 1
      if (request.url === '/start') {
        response.statusCode = 302
        response.setHeader('Location', '/article')
        response.end()
        return
      }
      if (requests < 4) {
        response.statusCode = 500
        response.end('temporary')
        return
      }
      response.setHeader('Content-Type', 'text/html')
      response.end('<main><h1>重试成功</h1></main>')
    }, async (url) => {
      const result = await webFetch({ url: `${url}/start`, allow_local_urls: true })
      expect(result.status_code).toBe(200)
      expect(result.url).toContain('/article')
      expect(result.content).toContain('重试成功')
      expect(requests).toBe(4)
    })
  })

  it('returns a friendly timeout', async () => {
    await serve((_request, response) => {
      setTimeout(() => response.end('<html>late</html>'), 1000)
    }, async (url) => {
      const result = await webFetch({ url, timeout: 100, allow_local_urls: true })
      expect(result.status_code).toBe(0)
      expect(result.warning).toContain('超时')
    })
  })

  it('rejects oversized pages with the HTTP status preserved', async () => {
    await serve((_request, response) => {
      response.setHeader('Content-Type', 'text/plain')
      response.end('x'.repeat(2048))
    }, async (url) => {
      const result = await webFetch({ url, max_content_length: 1024, allow_local_urls: true })
      expect(result.status_code).toBe(200)
      expect(result.warning).toContain('下载限制')
      expect(result.content).toBe('')
    })
  })

  it('registers a strict schema with no shell-related parameters', () => {
    const tool = LOCAL_TOOLS.find((item) => item.name === 'web_fetch')
    expect(tool).toMatchObject({ strict: true, inputSchema: { required: ['url'], additionalProperties: false } })
    expect(JSON.stringify(tool?.inputSchema)).not.toContain('command')
    expect(JSON.stringify(tool?.inputSchema)).toContain('allow_local_urls')
  })
})
