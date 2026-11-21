import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import JSZip from 'jszip'
import type { SkillDefinition, SkillHubItem, SkillHubListResult, SkillHubQuery, SkillHubUpdateCheckResult, SkillHubUpdateInfo } from '../../shared/types'
import type { Store } from './store'
import { installSkillFromDirectory } from './skill-import'

const API_BASE = 'https://api.skillhub.cn'
const listTimeoutMs = 20000
const downloadTimeoutMs = 120000
const maxDownloadBytes = 200 * 1024 * 1024
const defaultPageSize = 24

interface RawSkillHubItem {
  slug?: unknown
  name?: unknown
  description?: unknown
  description_zh?: unknown
  version?: unknown
  category?: unknown
  iconUrl?: unknown
  downloads?: unknown
  stars?: unknown
  score?: unknown
  updated_at?: unknown
  homepage?: unknown
  publisher?: { name?: unknown; verified?: unknown }
  namespace?: { handle?: unknown; publicSlug?: unknown }
}

interface ListPayload {
  code?: number
  message?: string
  data?: { skills?: RawSkillHubItem[]; total?: number }
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function mapHubItem(raw: RawSkillHubItem): SkillHubItem {
  return {
    slug: asString(raw.slug),
    name: asString(raw.name) || asString(raw.slug),
    description: asString(raw.description_zh) || asString(raw.description),
    version: asString(raw.version) || '1.0.0',
    category: asString(raw.category),
    iconUrl: asString(raw.iconUrl) || undefined,
    downloads: asNumber(raw.downloads),
    stars: asNumber(raw.stars),
    score: asNumber(raw.score),
    publisherName: asString(raw.publisher?.name) || asString(raw.namespace?.handle),
    publisherVerified: raw.publisher?.verified === true,
    homepage: asString(raw.homepage) || undefined,
    updatedAt: asNumber(raw.updated_at),
  }
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('请求 SkillHub 超时，请检查网络后重试')), timeoutMs)
  try {
    return await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

export async function fetchSkillHubSkills(query: SkillHubQuery = {}): Promise<SkillHubListResult> {
  const page = Math.max(1, Math.trunc(query.page || 1))
  const pageSize = Math.min(50, Math.max(1, Math.trunc(query.pageSize || defaultPageSize)))
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize), sortBy: query.sortBy || 'score', order: 'desc' })
  if (query.keyword?.trim()) params.set('keyword', query.keyword.trim())
  if (query.category?.trim()) params.set('category', query.category.trim())
  const response = await fetchWithTimeout(`${API_BASE}/api/skills?${params.toString()}`, listTimeoutMs)
  if (!response.ok) throw new Error(`SkillHub 列表请求失败（${response.status}）`)
  const payload = await response.json() as ListPayload
  if (payload.code !== 0) throw new Error(payload.message || 'SkillHub 返回了异常数据')
  const items = (payload.data?.skills || []).map(mapHubItem).filter((item) => item.slug)
  return { items, total: asNumber(payload.data?.total) || items.length, page, pageSize }
}

export async function fetchSkillHubSkill(slug: string): Promise<SkillHubItem | null> {
  const result = await fetchSkillHubSkills({ page: 1, pageSize: 50, keyword: slug, sortBy: 'updated_at' })
  return result.items.find((item) => item.slug === slug) || null
}

function numericVersion(value: string): number[] | null {
  const core = value.trim().replace(/^v/i, '').split(/[-+]/)[0]
  if (!/^\d+(?:\.\d+)*$/.test(core)) return null
  return core.split('.').map(Number)
}

function isNewerVersion(installed: SkillDefinition, remote: SkillHubItem): boolean {
  if (installed.version === remote.version) return false
  const local = numericVersion(installed.version)
  const latest = numericVersion(remote.version)
  if (local && latest) {
    for (let index = 0; index < Math.max(local.length, latest.length); index += 1) {
      const difference = (latest[index] || 0) - (local[index] || 0)
      if (difference !== 0) return difference > 0
    }
    return false
  }
  return remote.updatedAt > (installed.hubUpdatedAt || 0)
}

export async function checkSkillHubUpdates(store: Store): Promise<SkillHubUpdateCheckResult> {
  const installed = store.getSkills().filter((skill) => skill.hubSlug)
  const updates: SkillHubUpdateInfo[] = []
  let failed = 0
  let cursor = 0
  const worker = async () => {
    while (cursor < installed.length) {
      const skill = installed[cursor]
      cursor += 1
      try {
        const remote = await fetchSkillHubSkill(skill.hubSlug!)
        if (!remote) { failed += 1; continue }
        if (isNewerVersion(skill, remote)) updates.push({ slug: remote.slug, name: remote.name, installedVersion: skill.version, latestVersion: remote.version, iconUrl: remote.iconUrl, updatedAt: remote.updatedAt })
      } catch {
        failed += 1
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, installed.length) }, () => worker()))
  return { updates: updates.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')), checkedAt: Date.now(), failed }
}

async function downloadSkillArchive(slug: string): Promise<Buffer> {
  const response = await fetchWithTimeout(`${API_BASE}/api/v1/download?slug=${encodeURIComponent(slug)}`, downloadTimeoutMs)
  if (!response.ok) throw new Error(`技能包下载失败（${response.status}）`)
  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.length > maxDownloadBytes) throw new Error('技能包超过 200MB 上限，已中止安装')
  return buffer
}

async function extractArchive(buffer: Buffer, target: string): Promise<void> {
  const archive = await JSZip.loadAsync(buffer)
  const entries = Object.values(archive.files)
  if (!entries.some((entry) => !entry.dir && /(?:^|\/)SKILL\.md$/i.test(entry.name))) throw new Error('技能包缺少 SKILL.md，无法安装')
  for (const entry of entries) {
    if (entry.dir) continue
    const relative = entry.name.replace(/^\/+/, '')
    if (!relative || relative.includes('__MACOSX')) continue
    const destination = path.resolve(target, relative)
    if (destination !== target && !destination.startsWith(target + path.sep)) throw new Error('技能包包含非法路径，已中止安装')
    fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 })
    fs.writeFileSync(destination, await entry.async('nodebuffer'), { mode: 0o600 })
  }
}

export async function installSkillHubSkill(store: Store, slug: string, remote?: SkillHubItem): Promise<SkillDefinition> {
  const cleanSlug = slug.trim()
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}$/.test(cleanSlug)) throw new Error('技能标识无效')
  const archive = await downloadSkillArchive(cleanSlug)
  const temporary = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wbmax-skillhub-'))
  try {
    await extractArchive(archive, temporary)
    const existing = store.getSkills().find((skill) => skill.hubSlug === cleanSlug)
    const installed = await installSkillFromDirectory(store, temporary, {
      hubSlug: cleanSlug,
      source: remote?.homepage || `${API_BASE}/${cleanSlug}`,
      ...(existing ? { id: existing.id, enabled: existing.enabled, customCategory: existing.customCategory, group: existing.group } : {}),
    })
    const enriched = { ...installed, version: remote?.version || installed.version, hubVersion: remote?.version || installed.version, hubUpdatedAt: remote?.updatedAt, iconUrl: remote?.iconUrl || installed.iconUrl }
    store.saveSkills([...store.getSkills().filter((skill) => skill.id !== enriched.id), enriched])
    return enriched
  } finally {
    await fs.promises.rm(temporary, { recursive: true, force: true })
  }
}

export function skillHubInstalledSlugs(skills: SkillDefinition[]): Map<string, SkillDefinition> {
  return new Map(skills.filter((skill) => skill.hubSlug).map((skill) => [skill.hubSlug as string, skill]))
}
