/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import YAML from 'yaml'

const SCRIPT = path.resolve(__dirname, '../scripts/publish-merged-manifest.mjs')

let root: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aimate-manifest-'))
  // 伪造双架构产物：写入不同内容以便 sha512/size 可区分。
  const artifacts = [
    'AI-Mate-1.1.1-arm64.dmg',
    'AI-Mate-1.1.1-arm64.zip',
    'AI-Mate-1.1.1-x64.dmg',
    'AI-Mate-1.1.1-x64.zip',
  ]
  for (const [index, name] of artifacts.entries()) {
    fs.writeFileSync(path.join(root, name), `artifact-${index}-${'x'.repeat(16)}`)
  }
  // 历史版本残留：合并时必须被版本过滤排除。
  fs.writeFileSync(path.join(root, 'AI-Mate-1.0.2-arm64.dmg'), 'stale')
  const seed = {
    version: '1.1.1',
    files: [{ url: 'AI-Mate-1.1.1-arm64.zip', sha512: 'stale-hash', size: 1 }],
    path: 'AI-Mate-1.1.1-arm64.zip',
    sha512: 'stale-hash',
  }
  fs.writeFileSync(path.join(root, 'latest-mac.yml'), YAML.stringify(seed))
  process.env.GH_TOKEN = 'dummy'
  process.env.GITHUB_REPOSITORY = 'WelliJohn/AI-Mate'
  process.env.GITHUB_REF_NAME = 'v1.1.1'
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

function run(args: string[]) {
  return execFileSync(process.execPath, [SCRIPT, ...args, '--release-dir', root], {
    encoding: 'utf8',
    env: { ...process.env },
  })
}

describe('publish-merged-manifest（--dry-run）', () => {
  it('合并双架构全部产物并排除历史版本', () => {
    const output = run(['--platform', 'mac', '--dry-run'])
    expect(output).toContain('MANIFEST_MERGED')
    const manifest = YAML.parse(fs.readFileSync(path.join(root, 'latest-mac.yml'), 'utf8'))
    expect(manifest.version).toBe('1.1.1')
    const urls = manifest.files.map((f: { url: string }) => f.url)
    expect(urls).toEqual([
      'AI-Mate-1.1.1-arm64.dmg',
      'AI-Mate-1.1.1-arm64.zip',
      'AI-Mate-1.1.1-x64.dmg',
      'AI-Mate-1.1.1-x64.zip',
    ])
    expect(urls.some((u: string) => u.includes('1.0.2'))).toBe(false)
    // sha512/size 必须按磁盘文件重算，而不是沿用种子里的 stale 值。
    for (const entry of manifest.files) {
      expect(entry.sha512).not.toBe('stale-hash')
      expect(entry.size).toBeGreaterThan(10)
    }
    expect(manifest.path).toBe('AI-Mate-1.1.1-arm64.zip')
    expect(manifest.sha512).toBe(manifest.files.find((f: { url: string }) => f.url === manifest.path).sha512)
  })

  it('缺少任一架构时拒绝产出残缺清单', () => {
    fs.rmSync(path.join(root, 'AI-Mate-1.1.1-x64.zip'))
    fs.rmSync(path.join(root, 'AI-Mate-1.1.1-x64.dmg'))
    expect(() => run(['--platform', 'mac', '--dry-run'])).toThrow(/未覆盖双架构/)
  })

  it('Windows 平台要求 portable 绿色版产物', () => {
    fs.rmSync(path.join(root, 'AI-Mate-1.1.1-arm64.dmg'))
    fs.rmSync(path.join(root, 'AI-Mate-1.1.1-arm64.zip'))
    fs.rmSync(path.join(root, 'AI-Mate-1.1.1-x64.dmg'))
    fs.rmSync(path.join(root, 'AI-Mate-1.1.1-x64.zip'))
    fs.writeFileSync(path.join(root, 'latest.yml'), YAML.stringify({
      version: '1.1.1',
      files: [{ url: 'AI-Mate-Setup-1.1.1-arm64.exe' }],
      path: 'AI-Mate-Setup-1.1.1-arm64.exe',
    }))
    fs.writeFileSync(path.join(root, 'AI-Mate-Setup-1.1.1-arm64.exe'), 'a')
    fs.writeFileSync(path.join(root, 'AI-Mate-Setup-1.1.1-x64.exe'), 'b')
    expect(() => run(['--platform', 'windows', '--dry-run'])).toThrow(/portable/)
  })

  it('Windows 更新清单只含 NSIS 安装包，绿色版不参与自动更新', () => {
    fs.rmSync(path.join(root, 'AI-Mate-1.1.1-arm64.dmg'))
    fs.rmSync(path.join(root, 'AI-Mate-1.1.1-arm64.zip'))
    fs.rmSync(path.join(root, 'AI-Mate-1.1.1-x64.dmg'))
    fs.rmSync(path.join(root, 'AI-Mate-1.1.1-x64.zip'))
    fs.writeFileSync(path.join(root, 'latest.yml'), YAML.stringify({
      version: '1.1.1',
      files: [{ url: 'AI-Mate-Setup-1.1.1-arm64.exe' }],
      path: 'AI-Mate-Setup-1.1.1-arm64.exe',
    }))
    fs.writeFileSync(path.join(root, 'AI-Mate-Setup-1.1.1-arm64.exe'), 'a')
    fs.writeFileSync(path.join(root, 'AI-Mate-Setup-1.1.1-x64.exe'), 'b')
    fs.writeFileSync(path.join(root, 'AI-Mate-Portable-1.1.1-x64.exe'), 'c')
    const output = run(['--platform', 'windows', '--dry-run'])
    expect(output).toContain('MANIFEST_MERGED')
    const manifest = YAML.parse(fs.readFileSync(path.join(root, 'latest.yml'), 'utf8'))
    // Portable 与 Setup 都含 x64，electron-updater 会误选绿色版；清单必须只保留安装包。
    expect(manifest.files.map((f: { url: string }) => f.url).sort()).toEqual([
      'AI-Mate-Setup-1.1.1-arm64.exe',
      'AI-Mate-Setup-1.1.1-x64.exe',
    ])
    expect(manifest.files.some((f: { url: string }) => f.url.includes('Portable'))).toBe(false)
    // 主项固定 x64，避免沿用最后一次构建的 arm64 清单。
    expect(manifest.path).toBe('AI-Mate-Setup-1.1.1-x64.exe')
  })

  it('平台参数非法时直接失败', () => {
    expect(() => run(['--platform', 'linux', '--dry-run'])).toThrow(/--platform/)
  })
})
