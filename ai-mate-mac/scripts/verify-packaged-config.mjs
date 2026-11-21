#!/usr/bin/env node
import { createRequire } from 'node:module'
import path from 'node:path'
import process from 'node:process'

const require = createRequire(import.meta.url)
const { extractFile } = require('@electron/asar')
function argument(name, fallback) {
  const index = process.argv.indexOf(name)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback
}
const appBundle = path.resolve(argument('--app', 'release/mac-arm64/AI Mate.app'))
const asar = path.join(appBundle, 'Contents/Resources/app.asar')
try {
  const metadata = JSON.parse(extractFile(asar, 'package.json').toString('utf8'))
  const expectedVersion = argument('--version', metadata.version)
  const expectedServer = argument('--server', metadata.aimateServerUrl)
  if (metadata.version !== expectedVersion) throw new Error(`包内版本 ${metadata.version} 与 ${expectedVersion} 不一致`)
  if (metadata.aimateServerUrl !== expectedServer) throw new Error(`包内云地址 ${metadata.aimateServerUrl} 与 ${expectedServer} 不一致`)
  const url = new URL(metadata.aimateServerUrl)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('包内云地址无效')
  console.log(`PACKAGED_CONFIG_OK v${metadata.version} · ${metadata.aimateServerUrl}`)
} catch (error) {
  console.error(`PACKAGED_CONFIG_FAILED: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
