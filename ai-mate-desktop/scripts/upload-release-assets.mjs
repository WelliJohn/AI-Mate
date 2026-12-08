#!/usr/bin/env node
/**
 * 本地构建资产上传到 GitHub Release（Actions 额度不可用时的兜底通道）。
 *
 * 幂等：同名资产已存在则先删除再上传，可安全重复执行。
 * 环境变量：
 *   GH_TOKEN        具备 repo 权限的 PAT
 *   GITHUB_REPOSITORY  owner/repo
 *   AIMATE_RELEASE_TAG 目标 tag（如 v1.3.2）
 * 位置参数：待上传文件的绝对路径（可多个）。
 */
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

const token = process.env.GH_TOKEN
const repository = process.env.GITHUB_REPOSITORY
const tag = process.env.AIMATE_RELEASE_TAG || process.env.GITHUB_REF_NAME
const files = process.argv.slice(2)

if (!token || !repository || !tag || files.length === 0) {
  console.error('用法：GH_TOKEN=… GITHUB_REPOSITORY=owner/repo AIMATE_RELEASE_TAG=vX node upload-release-assets.mjs <file...>')
  process.exit(1)
}

const api = `https://api.github.com/repos/${repository}`
const headers = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'ai-mate-local-release',
}

async function request(method, url, body) {
  const response = await fetch(url, {
    method,
    headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`${method} ${url} -> HTTP ${response.status}: ${text.slice(0, 300)}`)
  return data
}

async function uploadOne(release, filePath) {
  const name = path.basename(filePath)
  const stat = await fs.stat(filePath)
  const stale = (release.assets ?? []).find((asset) => asset.name === name)
  if (stale) {
    console.log(`  删除同名旧资产 ${name} (id=${stale.id})`)
    await request('DELETE', `${api}/releases/assets/${stale.id}`)
    release.assets = release.assets.filter((asset) => asset.id !== stale.id)
  }
  const uploadUrl = release.upload_url.replace('{?name,label}', `?name=${encodeURIComponent(name)}`)
  const buffer = await fs.readFile(filePath)
  const response = await fetch(uploadUrl, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/octet-stream', 'Content-Length': String(buffer.length) },
    body: buffer,
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`上传 ${name} 失败 HTTP ${response.status}: ${text.slice(0, 300)}`)
  const asset = JSON.parse(text)
  console.log(`  ✓ ${name}  ${(stat.size / 1024 / 1024).toFixed(1)}MB  id=${asset.id}`)
  return asset
}

const release = await request('GET', `${api}/releases/tags/${encodeURIComponent(tag)}`)
console.log(`目标 Release：${release.name || tag} (id=${release.id})，待上传 ${files.length} 个资产`)
for (const file of files) {
  // createReadStream 仅用于在上传前确认文件可读，实际走 buffer（fetch 对大文件更稳）。
  createReadStream(file).close()
  await uploadOne(release, file)
}
console.log('UPLOAD_DONE')
