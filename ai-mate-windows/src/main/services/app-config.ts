import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { AI_MATE_SERVER_URL } from '../../shared/providers'

function validServerUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
  } catch { return false }
}

/** extraMetadata 会随包内 package.json 分发，终端用户无需配置环境变量。 */
export function serverUrlFromPackage(packagePath: string): string | undefined {
  try {
    const value = JSON.parse(fs.readFileSync(packagePath, 'utf8')).aimateServerUrl
    return validServerUrl(value) ? value.trim().replace(/\/+$/, '') : undefined
  } catch { return undefined }
}

export function resolveConfiguredServerUrl(smokeTest = false): string {
  if (smokeTest && validServerUrl(process.env.AIMATE_SMOKE_SERVER)) return process.env.AIMATE_SMOKE_SERVER!
  if (validServerUrl(process.env.AIMATE_SERVER_URL)) return process.env.AIMATE_SERVER_URL!
  return serverUrlFromPackage(path.join(app.getAppPath(), 'package.json')) || AI_MATE_SERVER_URL
}
