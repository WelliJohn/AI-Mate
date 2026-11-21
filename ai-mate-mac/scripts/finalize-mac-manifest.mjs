#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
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
  assert(typeof value === 'string' && value && path.basename(value) === value && !value.includes('..'), `非法产物文件名: ${value}`)
  return value
}

const manifestPath = path.resolve(argument('--manifest', 'release/latest-mac.yml'))
const packageJson = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'))
const expectedVersion = argument('--version', packageJson.version)
const root = path.dirname(manifestPath)

try {
  const manifest = YAML.parse(await fs.readFile(manifestPath, 'utf8'))
  assert(manifest?.version === expectedVersion, `清单版本 ${manifest?.version} 与期望版本 ${expectedVersion} 不一致`)
  assert(Array.isArray(manifest.files) && manifest.files.length > 0, '清单 files 不能为空')
  const primaryName = artifactName(manifest.path)
  let primaryHash = ''
  for (const entry of manifest.files) {
    const name = artifactName(entry?.url)
    assert(/\.(?:zip|dmg)$/i.test(name), `不支持的 Mac 产物: ${name}`)
    const file = path.join(root, name)
    const stat = await fs.stat(file)
    assert(stat.isFile() && stat.size > 0, `${name} 不是有效的非空文件`)
    entry.size = stat.size
    entry.sha512 = await sha512(file)
    if (name === primaryName) primaryHash = entry.sha512
  }
  assert(primaryHash, `path 指向的 ${primaryName} 不在 files 中`)
  manifest.sha512 = primaryHash
  manifest.releaseDate = new Date().toISOString()
  const temporary = `${manifestPath}.${process.pid}.tmp`
  await fs.writeFile(temporary, YAML.stringify(manifest, { lineWidth: 0 }), 'utf8')
  await fs.rename(temporary, manifestPath)
  console.log(`MAC_MANIFEST_FINALIZED v${manifest.version}`)
  for (const entry of manifest.files) console.log(`  ${entry.url} (${entry.size} bytes) · SHA-512 recomputed`)
} catch (error) {
  console.error(`MAC_MANIFEST_FINALIZE_FAILED: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
