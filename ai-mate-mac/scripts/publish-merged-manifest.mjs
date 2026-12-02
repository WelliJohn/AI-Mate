#!/usr/bin/env node
/**
 * 合并多架构自动更新清单并上传到 GitHub Release。
 *
 * 背景：工作流按架构串行多次调用 electron-builder，每次都会重新生成单架构的
 * latest-mac.yml / latest.yml 并经 --publish 覆盖上传，导致最终 Release 上的清单
 * 只剩「最后一次构建的架构」，另一架构用户的应用内更新永远检查不到新版本。
 *
 * 本脚本在全部架构构建完成后：
 *   1. 读取本地 release/ 下各架构生成的清单文件（构建产物仍在），按 files[].url 去重合并；
 *   2. 重新计算每个产物的 SHA-512 与 size，重写 releaseDate；
 *   3. 通过 Release Assets API 删除旧同名资产并上传合并后的清单。
 *
 * 用法：
 *   node scripts/publish-merged-manifest.mjs --platform mac|windows [--release-dir release]
 * 环境变量：GH_TOKEN、GITHUB_REPOSITORY（owner/repo）、GITHUB_REF_NAME（tag，如 v1.1.0）
 */
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import YAML from 'yaml'

const platform = process.argv.includes('--platform')
  ? process.argv[process.argv.indexOf('--platform') + 1]
  : ''
const releaseDir = process.argv.includes('--release-dir')
  ? process.argv[process.argv.indexOf('--release-dir') + 1]
  : 'release'

const manifestName = platform === 'mac' ? 'latest-mac.yml' : platform === 'windows' ? 'latest.yml' : ''
if (!manifestName) {
  console.error('必须指定 --platform mac 或 --platform windows')
  process.exit(1)
}
// 内置 GITHUB_REF_NAME 无法被 env: 覆盖，dispatch 在 main 上运行时会误读为 "main"，
// 统一以自定义 AIMATE_RELEASE_TAG 为准，GITHUB_REF_NAME 仅作兜底。
const tag = process.env.AIMATE_RELEASE_TAG || process.env.GITHUB_REF_NAME
const repo = process.env.GITHUB_REPOSITORY
const token = process.env.GH_TOKEN
if (!tag || !repo || !token) {
  console.error('缺少 AIMATE_RELEASE_TAG(或 GITHUB_REF_NAME) / GITHUB_REPOSITORY / GH_TOKEN 环境变量')
  process.exit(1)
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function sha512(file) {
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('base64')
}

async function github(method, pathname, body, contentType = 'application/json') {
  const response = await fetch(`https://api.github.com/repos/${repo}${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'ai-mate-release-bot',
      ...(body === undefined ? {} : { 'Content-Type': contentType }),
    },
    body: body === undefined ? undefined : body,
  })
  if (response.status === 204) return null
  const text = await response.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = { raw: text }
  }
  if (!response.ok) throw new Error(`${method} ${pathname} -> HTTP ${response.status}: ${text.slice(0, 300)}`)
  return data
}

async function main() {
  const manifestPath = path.resolve(releaseDir, manifestName)
  assert(existsSync(manifestPath), `本地清单不存在：${manifestPath}（请先完成全部架构构建）`)

  // 1. 合并：同一 releaseDir 内最终清单已由最后一次 electron-builder 生成，
  //    但历史架构产物文件仍在磁盘上，按产物文件反推并校验，确保所有架构都进清单。
  const manifest = YAML.parse(await fs.readFile(manifestPath, 'utf8'))
  const version = manifest.version
  assert(typeof version === 'string' && /^\d+\.\d+\.\d+/.test(version), `清单版本非法：${version}`)
  assert(Array.isArray(manifest.files) && manifest.files.length > 0, '清单 files 不能为空')

  // 收集磁盘上属于本次平台的全部可发布产物。
  // 只纳入与清单版本一致的产物，避免 release/ 里历史版本文件混入清单。
  const patterns = platform === 'mac'
    ? new RegExp(`^AI-Mate-${version.replaceAll('.', '\\.')}-(arm64|x64)\\.(zip|dmg)$`)
    : new RegExp(`^(AI-Mate-Setup-${version.replaceAll('.', '\\.')}-(arm64|x64)\\.exe|AI-Mate-Portable-${version.replaceAll('.', '\\.')}-x64\\.exe)$`)
  const onDisk = (await fs.readdir(releaseDir)).filter((name) => patterns.test(name)).sort()
  // 架构覆盖断言：两个架构的产物必须都在磁盘上，否则合并出的清单仍然缺架构。
  const archs = new Set(onDisk.map((name) => (/-arm64\./.test(name) ? 'arm64' : 'x64')))
  assert(archs.has('arm64') && archs.has('x64'), `产物未覆盖双架构（当前：${[...archs].join(',') || '无'}），拒绝发布残缺清单`)
  if (platform === 'windows') {
    // Windows 目标：NSIS x64 + NSIS arm64 + portable x64（portable 仅 x64，共 3 个产物）。
    assert(onDisk.some((name) => name.startsWith('AI-Mate-Portable-')), '缺少 Windows portable 绿色版产物')
    assert(onDisk.length === 3, `Windows 预期 3 个产物（Setup x64/arm64 + Portable x64），实际：${onDisk.join(', ') || '无'}`)
  } else {
    // macOS 目标：dmg + zip 各两个架构（共 4 个产物）。
    assert(onDisk.length === 4, `macOS 预期 4 个产物（dmg/zip × arm64/x64），实际：${onDisk.join(', ') || '无'}`)
  }

  // Windows 绿色版（portable）不能通过 NSIS 就地升级：electron-updater 的 findFile 会按
  // 文件名里的架构挑选 .exe，Portable 与 Setup 都含 x64，portable 排在前面时会被优先命中，
  // 导致自动更新下载便携版后安装失败。清单只保留 NSIS 安装包，portable 仍作为 Release 资产
  // 供手动下载，但不参与自动更新。
  const updatable = platform === 'windows'
    ? onDisk.filter((name) => !name.startsWith('AI-Mate-Portable-'))
    : onDisk
  if (platform === 'windows') {
    assert(updatable.length === 2, `Windows 更新清单应只含 Setup x64/arm64，实际：${updatable.join(', ') || '无'}`)
  }

  // 以磁盘产物为准重建 files（保留 electron-builder 原条目的其余字段无意义，统一重算）。
  // path 固定指向 x64 安装包，避免沿用最后一次构建（arm64）的清单主项。
  const primaryName = platform === 'windows'
    ? (updatable.find((name) => name.includes('-x64.')) ?? updatable[0])
    : manifest.path
  const mergedFiles = []
  for (const name of updatable) {
    const file = path.join(releaseDir, name)
    const stat = await fs.stat(file)
    mergedFiles.push({ url: name, sha512: await sha512(file), size: stat.size })
  }
  assert(mergedFiles.some((entry) => entry.url === primaryName), `清单 path 指向的 ${primaryName} 不在产物中`)

  const primary = mergedFiles.find((entry) => entry.url === primaryName)
  const merged = {
    version,
    files: mergedFiles,
    path: primaryName,
    sha512: primary.sha512,
    releaseDate: new Date().toISOString(),
  }
  const yamlText = YAML.stringify(merged, { lineWidth: 0 })
  await fs.writeFile(manifestPath, yamlText, 'utf8')
  console.log(`MANIFEST_MERGED ${manifestName} v${version}，共 ${mergedFiles.length} 个产物：`)
  for (const entry of mergedFiles) console.log(`  - ${entry.url} (${entry.size} bytes)`)

  // --dry-run：只在本地重写清单并打印，不触碰 GitHub，便于本机验证。
  if (process.argv.includes('--dry-run')) {
    console.log('DRY_RUN，跳过 Release 上传。')
    return
  }

  // 2. 上传：Release 中同名资产必须先删除（GitHub 不允许覆盖），再上传新文件。
  const release = await github('GET', `/releases/tags/${encodeURIComponent(tag)}`)
  const stale = (release.assets ?? []).filter((asset) => asset.name === manifestName)
  for (const asset of stale) {
    await github('DELETE', `/releases/assets/${asset.id}`)
    console.log(`已删除旧资产 ${manifestName} (id=${asset.id})`)
  }

  const uploadUrl = release.upload_url.replace('{?name,label}', `?name=${encodeURIComponent(manifestName)}`)
  const response = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'ai-mate-release-bot',
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(Buffer.byteLength(yamlText)),
    },
    body: yamlText,
  })
  if (!response.ok) throw new Error(`上传 ${manifestName} 失败 -> HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`)
  const uploaded = await response.json()
  console.log(`MANIFEST_UPLOADED ${manifestName} -> ${uploaded.browser_download_url}`)
}

main().catch((error) => {
  console.error(`PUBLISH_MANIFEST_FAILED: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
