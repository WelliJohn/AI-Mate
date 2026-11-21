import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import JSZip from 'jszip'
import { Store } from '../src/main/services/store'
import { checkSkillHubUpdates, fetchSkillHubSkill, fetchSkillHubSkills, installSkillHubSkill, skillHubInstalledSlugs } from '../src/main/services/skillhub'

let root = ''
let store: Store

const skillMarkdown = `---
slug: hub-demo
displayName: 市场演示技能
version: "3.0.0"
description: 来自 SkillHub 的演示技能，用于验证安装流程。
tools:
  - read
  - write
---

# 市场演示

按照规范读取资料并生成结构化结论。
`

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-skillhub-'))
  store = new Store(path.join(root, 'app-data'))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  fs.rmSync(root, { recursive: true, force: true })
})

async function buildSkillZip(markdown = skillMarkdown): Promise<Buffer> {
  const zip = new JSZip()
  zip.file('SKILL.md', markdown)
  zip.file('references/guide.md', '# 参考指南')
  zip.file('scripts/run.py', 'print("hub")')
  zip.file('.env', 'SECRET=ignored')
  return zip.generateAsync({ type: 'nodebuffer' })
}

function skillListResponse(version: string): Response {
  return new Response(JSON.stringify({ code: 0, data: { total: 1, skills: [{ slug: 'hub-demo', name: '市场演示技能', version, updated_at: 1794021767562, homepage: 'https://example.com/hub-demo' }] } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

describe('SkillHub marketplace service', () => {
  it('parses the public skill list response', async () => {
    const payload = {
      code: 0,
      data: {
        total: 1,
        skills: [{
          slug: 'hub-demo',
          name: '市场演示技能',
          description: '英文描述',
          description_zh: '中文描述',
          version: '3.0.0',
          category: 'dev-programming',
          iconUrl: 'https://example.com/icon.png',
          downloads: 12345,
          stars: 8,
          score: 9000,
          updated_at: 1794021767562,
          homepage: 'https://example.com/hub-demo',
          publisher: { name: '演示发布方', verified: true },
          namespace: { handle: 'demo' },
        }],
      },
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await fetchSkillHubSkills({ page: 2, pageSize: 24, keyword: '演示', sortBy: 'score' })
    expect(result.total).toBe(1)
    expect(result.page).toBe(2)
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({ slug: 'hub-demo', name: '市场演示技能', description: '中文描述', publisherName: '演示发布方', publisherVerified: true, downloads: 12345 })
    const requestUrl = String(fetchMock.mock.calls[0][0])
    expect(requestUrl).toContain('/api/skills?')
    expect(requestUrl).toContain('page=2')
    expect(requestUrl).toContain('keyword=%E6%BC%94%E7%A4%BA')
    expect(requestUrl).toContain('sortBy=score')
  })

  it('surfaces a readable error when the marketplace API fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('boom', { status: 502 })))
    await expect(fetchSkillHubSkills({})).rejects.toThrow('列表请求失败')
  })

  it('downloads, extracts and registers a skill package while dropping secrets', async () => {
    const archive = await buildSkillZip()
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/api/v1/download')) return new Response(new Uint8Array(archive), { status: 200 })
      throw new Error(`unexpected url ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)
    const installed = await installSkillHubSkill(store, 'hub-demo')
    expect(installed.hubSlug).toBe('hub-demo')
    expect(installed.name).toBe('市场演示技能')
    expect(installed.version).toBe('3.0.0')
    expect(installed.packageType).toBe('folder')
    expect(installed.resourcesPath).toBeDefined()
    expect(installed.source).toContain('hub-demo')
    expect(fs.existsSync(path.join(installed.resourcesPath!, 'SKILL.md'))).toBe(true)
    expect(fs.existsSync(path.join(installed.resourcesPath!, 'references', 'guide.md'))).toBe(true)
    expect(fs.existsSync(path.join(installed.resourcesPath!, 'scripts', 'run.py'))).toBe(true)
    expect(fs.existsSync(path.join(installed.resourcesPath!, '.env'))).toBe(false)
    const persisted = store.getSkills().find((skill) => skill.hubSlug === 'hub-demo')
    expect(persisted?.id).toBe(installed.id)
    expect(skillHubInstalledSlugs(store.getSkills()).get('hub-demo')?.id).toBe(installed.id)
  })

  it('rejects an archive without SKILL.md', async () => {
    const zip = new JSZip()
    zip.file('readme.txt', 'no skill entry')
    const archive = await zip.generateAsync({ type: 'nodebuffer' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array(archive), { status: 200 })))
    await expect(installSkillHubSkill(store, 'broken-pkg')).rejects.toThrow('缺少 SKILL.md')
  })

  it('contains archive entries inside the extraction directory', async () => {
    const zip = new JSZip()
    zip.file('SKILL.md', skillMarkdown)
    zip.file('../escape.txt', 'malicious')
    const archive = await zip.generateAsync({ type: 'nodebuffer' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array(archive), { status: 200 })))
    const installed = await installSkillHubSkill(store, 'evil-pkg')
    expect(fs.existsSync(path.join(root, 'escape.txt'))).toBe(false)
    const entries = fs.readdirSync(installed.resourcesPath!)
    expect(entries).toContain('SKILL.md')
  })

  it('detects newer versions without treating remote downgrades as updates', async () => {
    const archive = await buildSkillZip()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array(archive), { status: 200 })))
    await installSkillHubSkill(store, 'hub-demo')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(skillListResponse('3.1.0')))
    const available = await checkSkillHubUpdates(store)
    expect(available.failed).toBe(0)
    expect(available.updates).toEqual([expect.objectContaining({ slug: 'hub-demo', installedVersion: '3.0.0', latestVersion: '3.1.0' })])
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(skillListResponse('2.9.0')))
    const downgrade = await checkSkillHubUpdates(store)
    expect(downgrade.updates).toEqual([])
  })

  it('preserves identity and organization while replacing an installed skill', async () => {
    const original = await buildSkillZip()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array(original), { status: 200 })))
    const installed = await installSkillHubSkill(store, 'hub-demo')
    store.saveSkills(store.getSkills().map((skill) => skill.id === installed.id ? { ...skill, enabled: false } : skill))
    store.organizeSkills([installed.id], { customCategory: '团队技能', group: '常用' })
    fs.writeFileSync(path.join(installed.resourcesPath!, 'local-note.txt'), 'replace me')
    const remoteArchive = await buildSkillZip(skillMarkdown.replace('用于验证安装流程', '用于验证更新流程'))
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('/api/v1/download') ? new Response(new Uint8Array(remoteArchive), { status: 200 }) : skillListResponse('3.1.0')))
    const remote = await fetchSkillHubSkill('hub-demo')
    const updated = await installSkillHubSkill(store, 'hub-demo', remote!)
    expect(updated.id).toBe(installed.id)
    expect(updated.version).toBe('3.1.0')
    expect(updated.enabled).toBe(false)
    expect(updated.customCategory).toBe('团队技能')
    expect(updated.group).toBe('常用')
    expect(updated.hubVersion).toBe('3.1.0')
    expect(updated.hubUpdatedAt).toBe(1794021767562)
    expect(fs.existsSync(path.join(updated.resourcesPath!, 'local-note.txt'))).toBe(false)
    expect(store.getSkills().filter((skill) => skill.hubSlug === 'hub-demo')).toHaveLength(1)
    expect(fs.readFileSync(path.join(updated.resourcesPath!, 'SKILL.md'), 'utf8')).toContain('用于验证更新流程')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(skillListResponse('3.1.0')))
    expect((await checkSkillHubUpdates(store)).updates).toEqual([])
  })

  it('restores the previous package when saving an update fails', async () => {
    const original = await buildSkillZip()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array(original), { status: 200 })))
    const installed = await installSkillHubSkill(store, 'hub-demo')
    const entry = path.join(installed.resourcesPath!, 'SKILL.md')
    const previous = fs.readFileSync(entry, 'utf8')
    const remoteArchive = await buildSkillZip(skillMarkdown.replace('3.0.0', '3.1.0'))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array(remoteArchive), { status: 200 })))
    vi.spyOn(store, 'saveSkills').mockImplementationOnce(() => { throw new Error('disk full') })
    await expect(installSkillHubSkill(store, 'hub-demo')).rejects.toThrow('disk full')
    expect(fs.readFileSync(entry, 'utf8')).toBe(previous)
    expect(store.getSkills().find((skill) => skill.id === installed.id)?.version).toBe('3.0.0')
  })

  it('keeps update checks non-blocking when a remote lookup fails', async () => {
    const archive = await buildSkillZip()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array(archive), { status: 200 })))
    await installSkillHubSkill(store, 'hub-demo')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const result = await checkSkillHubUpdates(store)
    expect(result.updates).toEqual([])
    expect(result.failed).toBe(1)
  })

  it('refuses to delete built-in skills while still allowing enable/disable', async () => {
    const builtin = store.getSkills().find((skill) => skill.builtin)
    expect(builtin).toBeDefined()
    await expect(store.deleteSkill(builtin!.id)).rejects.toThrow('系统内嵌技能不可删除')
    const toggled = await Promise.resolve(store.saveSkills(store.getSkills().map((skill) => skill.id === builtin!.id ? { ...skill, enabled: false } : skill)))
    expect(toggled.find((skill) => skill.id === builtin!.id)?.enabled).toBe(false)
    const reEnabled = store.saveSkills(store.getSkills().map((skill) => skill.id === builtin!.id ? { ...skill, enabled: true } : skill))
    expect(reEnabled.find((skill) => skill.id === builtin!.id)?.enabled).toBe(true)
  })
})
