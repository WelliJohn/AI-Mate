import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { serverUrlFromPackage } from '../src/main/services/app-config'

vi.mock('electron', () => ({ app: { getAppPath: () => process.cwd() } }))
const directories: string[] = []
afterEach(async () => { await Promise.all(directories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true }))) })

async function packageFile(content: string): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aimate-config-'))
  directories.push(directory)
  const file = path.join(directory, 'package.json')
  await fs.writeFile(file, content)
  return file
}

describe('packaged cloud configuration', () => {
  it('reads the build-time server URL from extraMetadata', async () => {
    expect(serverUrlFromPackage(await packageFile(JSON.stringify({ aimateServerUrl: 'https://mate.example.com/aimate/api' })))).toBe('https://mate.example.com/aimate/api')
  })
  it('fails closed for malformed or non-http configuration', async () => {
    expect(serverUrlFromPackage(await packageFile(JSON.stringify({ aimateServerUrl: 'ftp://example.com' })))).toBeUndefined()
    expect(serverUrlFromPackage(await packageFile('{broken'))).toBeUndefined()
    expect(serverUrlFromPackage(path.join(os.tmpdir(), 'missing-aimate-package.json'))).toBeUndefined()
  })
})
