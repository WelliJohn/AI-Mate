#!/usr/bin/env node
/**
 * v1.5.3 一次性补救：把已发布的正式 Release 标记为未签名预览版（prerelease），
 * 并替换为带 Gatekeeper/SmartScreen 说明的发布说明。
 *
 * 用法：
 *   GH_TOKEN=ghp_xxx node scripts/patch-v1.5.3-preview.mjs
 *
 * 幂等：重复运行只会再次确保 prerelease=true 与说明内容一致，不会创建新 Release、不动资产。
 * 后续版本由 ensure-release.mjs 的 AIMATE_UNSIGNED_PREVIEW 开关自动处理，本脚本可删除。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = process.env.GITHUB_REPOSITORY || 'WelliJohn/AI-Mate'
const tag = 'v1.5.3'
const token = process.env.GH_TOKEN
if (!token) {
  console.error('缺少 GH_TOKEN（需要 repo 权限的 PAT）。')
  process.exit(1)
}

const notesPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../.github/v1.5.3-preview-notes.md',
)
const body = fs.readFileSync(notesPath, 'utf8')

const api = `https://api.github.com/repos/${repo}`
const headers = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'ai-mate-release-bot',
  'Content-Type': 'application/json',
}

const response = await fetch(`${api}/releases/tags/${encodeURIComponent(tag)}`, { headers })
if (!response.ok) {
  throw new Error(`获取 Release 失败 HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`)
}
const release = await response.json()
console.log(`目标 Release id=${release.id}，当前 draft=${release.draft} prerelease=${release.prerelease}`)

const patch = await fetch(`${api}/releases/${release.id}`, {
  method: 'PATCH',
  headers,
  body: JSON.stringify({ prerelease: true, body, name: '1.5.3 未签名预览版' }),
})
if (!patch.ok) {
  throw new Error(`更新 Release 失败 HTTP ${patch.status}: ${(await patch.text()).slice(0, 300)}`)
}
const updated = await patch.json()
console.log(
  `PATCH_DONE prerelease=${updated.prerelease} draft=${updated.draft} name=${updated.name}`,
)
console.log(`发布页：${updated.html_url}`)
