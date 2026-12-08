/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const scriptPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../scripts/ensure-release.mjs',
)

let preloadPath = ''
let callsPath = ''
let listPath = ''

/**
 * 脚本通过全局 fetch 访问 GitHub API。用 --import 预加载模块替换 fetch，
 * 把每次调用落盘，便于断言请求方法、路径与 body。
 */
function writePreload() {
  const preload = `
const fs = require('node:fs')
const callsPath = process.env.MOCK_CALLS_FILE
const listPath = process.env.MOCK_LIST_FILE
globalThis.fetch = async (url, options = {}) => {
  const calls = JSON.parse(fs.readFileSync(callsPath, 'utf8'))
  const body = options.body ? JSON.parse(options.body) : undefined
  calls.push({ url: String(url), method: options.method || 'GET', body })
  fs.writeFileSync(callsPath, JSON.stringify(calls))
  const text = (status, payload) => ({
    status,
    ok: status >= 200 && status < 300,
    text: async () => JSON.stringify(payload),
  })
  if (url.endsWith('/releases?per_page=100')) {
    return text(200, JSON.parse(fs.readFileSync(listPath, 'utf8')))
  }
  if (options.method === 'DELETE') return { status: 204, ok: true, text: async () => '' }
  // POST/PATCH 回显入参，脚本据此判断 draft/prerelease 是否符合预期。
  return text(200, { id: 99, draft: false, ...(body || {}) })
}
`
  preloadPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aimate-ensure-')), 'mock.cjs')
  fs.writeFileSync(preloadPath, preload)
}

function run(env: Record<string, string>, list: unknown[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aimate-ensure-run-'))
  callsPath = path.join(dir, 'calls.json')
  listPath = path.join(dir, 'list.json')
  fs.writeFileSync(callsPath, '[]')
  fs.writeFileSync(listPath, JSON.stringify(list))
  // Windows 的绝对路径（C:\...）会被 Node 解析成 c: 协议；统一转成 file:// URL，
  // 让 --import 在 macOS / Windows 行为一致。
  const result = spawnSync(process.execPath, ['--import', pathToFileURL(preloadPath).href, scriptPath], {
    encoding: 'utf8',
    env: {
      ...process.env,
      // CI 的 job 级 env 会带上 AIMATE_UNSIGNED_PREVIEW=1；这里显式清空，
      // 让每个用例只通过 ...env 控制预览模式，避免「默认正式版」用例被环境污染。
      AIMATE_UNSIGNED_PREVIEW: '',
      GH_TOKEN: 'dummy-token',
      AIMATE_RELEASE_TAG: 'v1.5.3',
      GITHUB_REPOSITORY: 'WelliJohn/AI-Mate',
      MOCK_CALLS_FILE: callsPath,
      MOCK_LIST_FILE: listPath,
      ...env,
    },
  })
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    calls: JSON.parse(fs.readFileSync(callsPath, 'utf8')) as Array<{
      url: string
      method: string
      body?: Record<string, unknown>
    }>,
  }
}

beforeEach(writePreload)

afterEach(() => {
  for (const file of [preloadPath, callsPath, listPath]) {
    if (file) fs.rmSync(path.dirname(file), { recursive: true, force: true })
  }
})

describe('ensure-release 未签名预览模式', () => {
  it('无现存 Release 时以 prerelease 创建，并在说明顶部加风险提示', () => {
    const result = run({ AIMATE_UNSIGNED_PREVIEW: '1' }, [])
    expect(result.status, result.stderr).toBe(0)
    const post = result.calls.find((call) => call.method === 'POST')
    expect(post).toBeDefined()
    expect(post?.body).toMatchObject({
      tag_name: 'v1.5.3',
      draft: false,
      prerelease: true,
    })
    expect(String(post?.body?.body)).toContain('未签名预览版')
  })

  it('已存在正式 Release 时幂等 PATCH 为预览版，且不重复创建', () => {
    const result = run(
      { AIMATE_UNSIGNED_PREVIEW: '1' },
      [{ id: 7, tag_name: 'v1.5.3', draft: false, prerelease: false, body: '旧说明' }],
    )
    expect(result.status, result.stderr).toBe(0)
    expect(result.calls.some((call) => call.method === 'POST')).toBe(false)
    const patch = result.calls.find((call) => call.method === 'PATCH')
    expect(patch?.url).toContain('/releases/7')
    expect(patch?.body).toMatchObject({ prerelease: true })
    expect(String(patch?.body?.body)).toContain('未签名预览版')
    expect(String(patch?.body?.body)).toContain('旧说明')
  })

  it('默认（未设置开关）仍创建正式 Release', () => {
    const result = run({}, [])
    expect(result.status, result.stderr).toBe(0)
    const post = result.calls.find((call) => call.method === 'POST')
    expect(post?.body).toMatchObject({ prerelease: false })
    expect(String(post?.body?.body)).not.toContain('未签名预览版')
  })

  it('签名构建复跑同一 tag 时把预览标记转正', () => {
    const result = run(
      {},
      [{ id: 8, tag_name: 'v1.5.3', draft: false, prerelease: true, body: '含未签名预览版提示的旧说明' }],
    )
    expect(result.status, result.stderr).toBe(0)
    const patch = result.calls.find((call) => call.method === 'PATCH')
    expect(patch?.body).toEqual({ prerelease: false })
  })

  it('转正时移除结构化的未签名预览提示', () => {
    const body = [
      '> ⚠️ **未签名预览版（未经 Apple 公证 / Windows 代码签名）**',
      '> 首次打开可能被 Gatekeeper / SmartScreen 拦截。',
      '> macOS 版不支持应用内自动安装。',
      'AI Mate 1.5.3 — 直连优先的双平台本地 AI 工作台。',
    ].join('\n')
    const result = run(
      {},
      [{ id: 9, tag_name: 'v1.5.3', draft: false, prerelease: true, body }],
    )
    expect(result.status, result.stderr).toBe(0)
    const patch = result.calls.find((call) => call.method === 'PATCH')
    expect(patch?.body).toMatchObject({ prerelease: false })
    expect(String(patch?.body?.body)).toBe('AI Mate 1.5.3 — 直连优先的双平台本地 AI 工作台。')
  })

  it('转正最新预览版时恢复 Latest 标记', () => {
    const result = run(
      {},
      [
        { id: 10, tag_name: 'v1.5.3', draft: false, prerelease: true, body: 'AI Mate 1.5.3', created_at: '2026-12-07T13:58:39Z' },
        { id: 11, tag_name: 'v1.6.6', draft: false, prerelease: false, body: 'AI Mate 1.6.6', created_at: '2026-12-07T12:55:28Z' },
      ],
    )
    expect(result.status, result.stderr).toBe(0)
    const patch = result.calls.find((call) => call.method === 'PATCH')
    expect(patch?.body).toMatchObject({ prerelease: false, make_latest: 'true' })
  })

  it('已正式但未获得 Latest 的最新版本会幂等补设', () => {
    const result = run(
      {},
      [
        { id: 12, tag_name: 'v1.5.3', draft: false, prerelease: false, body: 'AI Mate 1.5.3', created_at: '2026-12-07T13:58:39Z' },
        { id: 13, tag_name: 'v1.6.6', draft: false, prerelease: false, body: 'AI Mate 1.6.6', created_at: '2026-12-07T12:55:28Z' },
      ],
    )
    expect(result.status, result.stderr).toBe(0)
    const patch = result.calls.find((call) => call.method === 'PATCH')
    expect(patch?.body).toMatchObject({ prerelease: false, make_latest: 'true' })
  })
})
