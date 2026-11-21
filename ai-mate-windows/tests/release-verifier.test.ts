import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'

const execute = promisify(execFile)
const script = path.resolve('scripts/verify-release.mjs')
const VERSION = '9.9.9'
const artifacts = [
  `AI-Mate-${VERSION}-Windows-Setup-x64.exe`,
  `AI-Mate-${VERSION}-Windows-Portable-x64.exe`,
]
const temporaryDirectories: string[] = []
afterEach(async () => { await Promise.all(temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true }))) })

function sha256(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

async function fixture(options: { checksum?: boolean; blockmap?: boolean } = {}): Promise<string> {
  const { checksum = true, blockmap = true } = options
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aimate-win-release-test-'))
  temporaryDirectories.push(directory)
  for (const name of artifacts) {
    await fs.writeFile(path.join(directory, name), Buffer.from(`installer-${name}`))
  }
  if (blockmap) await fs.writeFile(path.join(directory, `${artifacts[0]}.blockmap`), 'blockmap')
  if (checksum) {
    const lines = []
    for (const name of artifacts) lines.push(`${sha256(await fs.readFile(path.join(directory, name)))}  ${name}`)
    await fs.writeFile(path.join(directory, `AI-Mate-${VERSION}-Windows-SHA256.txt`), `${lines.join('\n')}\n`)
  }
  return directory
}

describe('release artifact verifier', () => {
  it('accepts a complete Windows release with matching checksums and blockmap', async () => {
    const directory = await fixture()
    const { stdout } = await execute(process.execPath, [script, '--dir', directory, '--version', VERSION])
    expect(stdout).toContain(`RELEASE_VERIFY_OK v${VERSION}`)
    expect(stdout).toContain('SHA-256 OK')
  })

  it('rejects a modified installer even when its size still matches', async () => {
    const directory = await fixture()
    const file = path.join(directory, artifacts[0])
    const original = await fs.readFile(file)
    original[0] = original[0] ^ 1
    await fs.writeFile(file, original)
    await expect(execute(process.execPath, [script, '--dir', directory, '--version', VERSION]))
      .rejects.toMatchObject({ stderr: expect.stringContaining('SHA-256 不一致') })
  })

  it('rejects a missing blockmap because differential downloads depend on it', async () => {
    const directory = await fixture({ blockmap: false })
    await expect(execute(process.execPath, [script, '--dir', directory, '--version', VERSION]))
      .rejects.toMatchObject({ stderr: expect.stringContaining('RELEASE_VERIFY_FAILED') })
  })

  it('rejects a checksum file with unknown extra entries', async () => {
    const directory = await fixture()
    const checksum = path.join(directory, `AI-Mate-${VERSION}-Windows-SHA256.txt`)
    await fs.appendFile(checksum, `${'a'.repeat(64)}  AI-Mate-0.0.1-Windows-Setup-x64.exe\n`)
    await expect(execute(process.execPath, [script, '--dir', directory, '--version', VERSION]))
      .rejects.toMatchObject({ stderr: expect.stringContaining('未知条目') })
  })

  it('regenerates the checksum file with --write and then verifies it', async () => {
    const directory = await fixture({ checksum: false })
    const { stdout } = await execute(process.execPath, [script, '--dir', directory, '--version', VERSION, '--write'])
    expect(stdout).toContain(`RELEASE_VERIFY_OK v${VERSION}`)
    const checksum = await fs.readFile(path.join(directory, `AI-Mate-${VERSION}-Windows-SHA256.txt`), 'utf8')
    expect(checksum).toContain(artifacts[0])
    expect(checksum.split(/\r?\n/).filter(Boolean)).toHaveLength(2)
  })
})
