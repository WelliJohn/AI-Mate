#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import YAML from 'yaml'

function argument(name, fallback) {
  const index = process.argv.indexOf(name)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback
}
function assert(condition, message) {
  if (!condition) throw new Error(message)
}
async function sha512(file) {
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('base64')
}
function artifactName(value) {
  assert(typeof value === 'string' && value && !value.includes('\\') && !/^[a-z]+:\/\//i.test(value), `非法产物地址: ${value}`)
  const name = decodeURIComponent(value)
  assert(!name.startsWith('/') && path.posix.normalize(name) === name && !name.includes('../') && !name.includes('?') && !name.includes('#'), `产物地址必须是无跳转的相对文件名: ${value}`)
  return name
}

const explicitManifest = argument('--manifest', '')
// 默认同时支持 mac 的 latest-mac.yml 与 Windows 的 latest.yml，取实际存在者。
const defaultManifest = await fs.access(path.resolve('release/latest-mac.yml')).then(() => 'release/latest-mac.yml').catch(() => 'release/latest.yml')
const manifestPath = path.resolve(explicitManifest || defaultManifest)
const packageJson = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'))
const expectedVersion = argument('--version', packageJson.version)
const requireBlockmaps = process.argv.includes('--require-blockmaps')
const root = path.dirname(manifestPath)

try {
  const manifest = YAML.parse(await fs.readFile(manifestPath, 'utf8'))
  assert(manifest && typeof manifest === 'object', '更新清单为空')
  assert(manifest.version === expectedVersion, `清单版本 ${manifest.version} 与期望版本 ${expectedVersion} 不一致`)
  assert(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(manifest.version), `版本号无效: ${manifest.version}`)
  assert(Array.isArray(manifest.files) && manifest.files.length > 0, '清单 files 不能为空')
  const names = new Set()
  const verified = []
  for (const entry of manifest.files) {
    const name = artifactName(entry?.url)
    assert(!names.has(name), `清单包含重复产物: ${name}`)
    names.add(name)
    assert(typeof entry.sha512 === 'string' && Buffer.from(entry.sha512, 'base64').length === 64, `${name} 缺少有效 SHA-512`)
    assert(Number.isSafeInteger(entry.size) && entry.size > 0, `${name} 缺少有效文件大小`)
    const file = path.join(root, name)
    const stat = await fs.stat(file)
    assert(stat.isFile(), `${name} 不是普通文件`)
    assert(stat.size === entry.size, `${name} 大小不一致：清单 ${entry.size}，实际 ${stat.size}`)
    assert(await sha512(file) === entry.sha512, `${name} SHA-512 校验失败`)
    // mac 差分更新依赖 zip/dmg 的 blockmap；Windows NSIS 安装包同样产出 .exe.blockmap。
    if (requireBlockmaps && /\.(zip|dmg)$/i.test(name)) await fs.access(`${file}.blockmap`)
    if (requireBlockmaps && /^AI-Mate-Setup-.*\.exe$/i.test(name)) await fs.access(`${file}.blockmap`)
    verified.push({ name, size: stat.size })
  }
  const primaryName = artifactName(manifest.path)
  assert(names.has(primaryName), `path 指向的 ${primaryName} 不在 files 中`)
  // mac 在线升级必须提供 ZIP（DMG 不能差分更新）；Windows 主产物为 NSIS .exe。
  if (path.basename(manifestPath) === 'latest-mac.yml') {
    assert(primaryName.toLowerCase().endsWith('.zip'), 'Mac 自动更新必须提供 ZIP，只有 DMG 不能在线升级')
  }
  const output = { version: manifest.version, root, files: verified }
  if (process.argv.includes('--json')) console.log(JSON.stringify(output))
  else {
    console.log(`RELEASE_VERIFY_OK v${manifest.version}`)
    for (const file of verified) console.log(`  ${file.name} (${file.size} bytes) · SHA-512 OK`)
    if (requireBlockmaps) console.log('  blockmap 文件齐全')
  }
} catch (error) {
  console.error(`RELEASE_VERIFY_FAILED: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
