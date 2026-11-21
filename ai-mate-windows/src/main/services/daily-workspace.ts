import fs from 'node:fs'
import path from 'node:path'

export function dailyFolderName(date: Date = new Date()): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function ensureDailyWorkspace(root: string, date: Date = new Date()): string {
  const target = path.join(root, dailyFolderName(date))
  fs.mkdirSync(target, { recursive: true })
  return target
}
