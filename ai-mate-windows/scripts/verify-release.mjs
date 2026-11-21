#!/usr/bin/env node
// Windows 发布产物校验：版本一致、Setup/Portable/blockmap 齐全、SHA256.txt 与实际文件一致。
// 用法：
//   node scripts/verify-release.mjs             # 校验 release/ 下当前版本产物
//   node scripts/verify-release.mjs --write     # 重新生成 AI-Mate-<v>-Windows-SHA256.txt 后校验
//   node scripts/verify-release.mjs --version 9.9.9 --json
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

function argument(name, fallback) {
  const index = process.argv.indexOf(name)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback
}
function assert(condition, message) {
  if (!condition) throw new Error(message)
}
async function sha256(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}
async function fileSize(file) {
  const stat = await fs.stat(file)
  assert(stat.isFile(), `${path.basename(file)} 不是普通文件`)
  assert(stat.size > 0, `${path.basename(file)} 文件为空`)
  return stat.size
}

const packageJson = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'))
const version = argument('--version', packageJson.version)
const root = path.resolve(argument('--dir', 'release'))
const checksumName = `AI-Mate-${version}-Windows-SHA256.txt`
const artifacts = [
  `AI-Mate-${version}-Windows-Setup-x64.exe`,
  `AI-Mate-${version}-Windows-Portable-x64.exe`,
]

try {
  assert(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version), `版本号无效: ${version}`)

  const verified = []
  const hashes = new Map()
  for (const name of artifacts) {
    const file = path.join(root, name)
    const size = await fileSize(file)
    const hash = await sha256(file)
    hashes.set(name, hash)
    verified.push({ name, size, sha256: hash })
  }
  // NSIS 差量更新依赖 blockmap；缺失时在线差量下载会退化为全量。
  await fileSize(path.join(root, `${artifacts[0]}.blockmap`))

  const checksumPath = path.join(root, checksumName)
  if (process.argv.includes('--write')) {
    const lines = verified.map((entry) => `${entry.sha256}  ${entry.name}`)
    await fs.writeFile(checksumPath, `${lines.join('\n')}\n`, 'utf8')
    verified.push({ name: checksumName, size: Buffer.byteLength(`${lines.join('\n')}\n`) })
  } else {
    await fileSize(checksumPath)
    const listed = new Map()
    for (const line of (await fs.readFile(checksumPath, 'utf8')).split(/\r?\n/)) {
      if (!line.trim()) continue
      const match = /^([a-f0-9]{64})\s+(\S+)$/.exec(line.trim())
      assert(match, `SHA256.txt 行格式无效: ${line}`)
      assert(!listed.has(match[2]), `SHA256.txt 包含重复条目: ${match[2]}`)
      listed.set(match[2], match[1])
    }
    for (const [name, expected] of hashes) {
      const actual = listed.get(name)
      assert(actual, `SHA256.txt 缺少条目: ${name}`)
      assert(actual.toLowerCase() === expected.toLowerCase(), `${name} SHA-256 不一致：清单 ${actual}，实际 ${expected}`)
      listed.delete(name)
    }
    assert(listed.size === 0, `SHA256.txt 含未知条目: ${[...listed.keys()].join(', ')}`)
    verified.push({ name: checksumName, size: (await fs.stat(checksumPath)).size })
  }

  const output = { version, root, files: verified }
  if (process.argv.includes('--json')) console.log(JSON.stringify(output))
  else {
    console.log(`RELEASE_VERIFY_OK v${version}`)
    for (const file of verified) console.log(`  ${file.name} (${file.size} bytes) · SHA-256 OK`)
  }
} catch (error) {
  console.error(`RELEASE_VERIFY_FAILED: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
