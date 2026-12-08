/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod'
import type { SkillDefinition } from '../../shared/types'
import type { Store } from './store'
import { insideRoot } from './security'

const categories = ['办公效率', '文件处理', '开发辅助', '分析研究', '自定义'] as const
const localTools = ['list_files', 'read_file', 'extract_document', 'ocr_document', 'write_file', 'generate_qr_code', 'search_files', 'create_document', 'edit_document', 'merge_pdf', 'extract_pdf_pages', 'python_run', 'shell_exec', 'parse_pdf', 'batch_read_files', 'batch_write_files', 'batch_extract_documents', 'web_fetch']
const skillSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-_]{1,80}$/),
  name: z.string().min(1).max(200),
  description: z.string().min(1).max(5000),
  category: z.enum(categories),
  version: z.string().max(50),
  prompt: z.string().min(1).max(50 * 1024 * 1024),
  tools: z.array(z.enum(localTools as [string, ...string[]])).max(20),
  enabled: z.boolean().default(true),
})
const toolAliases: Record<string, string> = {
  list: 'list_files', glob: 'list_files', list_files: 'list_files',
  read: 'read_file', read_file: 'read_file', extract: 'extract_document', extract_document: 'extract_document',
  write: 'write_file', edit: 'write_file', write_file: 'write_file', search: 'search_files', grep: 'search_files', search_files: 'search_files',
  office: 'create_document', document: 'create_document', docs: 'create_document', pdf: 'create_document', create_document: 'create_document',
  ocr: 'ocr_document', vision: 'ocr_document', ocr_document: 'ocr_document',
  edit_document: 'edit_document', merge_pdf: 'merge_pdf', pdf_merge: 'merge_pdf', extract_pdf_pages: 'extract_pdf_pages', pdf_extract: 'extract_pdf_pages',
  python: 'python_run', exec: 'shell_exec', bash: 'shell_exec', shell: 'shell_exec', run: 'shell_exec', run_command: 'shell_exec',
}
const ignoredDirectories = new Set(['.git', 'node_modules', '.venv', 'venv', 'dist', 'out', 'release', 'coverage', '__pycache__', '.idea', '.vscode'])

function metadataId(value: unknown, target: string): string {
  const fallback = `custom-${createHash('sha256').update(target).digest('hex').slice(0, 12)}`
  if (typeof value !== 'string' || !value.trim()) return fallback
  const normalized = value.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
  return normalized ? `custom-${normalized}`.slice(0, 80) : fallback
}

function normalizeTools(value: unknown): string[] {
  const declared = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,，\s]+/) : []
  const mapped = declared.map((tool) => String(tool).trim()).filter(Boolean).map((tool) => toolAliases[tool]).filter((tool): tool is string => Boolean(tool))
  return [...new Set(['list_files', 'read_file', 'extract_document', 'search_files', ...(declared.length ? [] : ['write_file', 'create_document']), ...mapped])]
}

function fallbackScalar(value: string): unknown {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (trimmed === 'true') return true
  if (trimmed === 'false') return false
  if (trimmed.startsWith('[') || trimmed.startsWith('{') || /^(['"]).*\1$/.test(trimmed)) {
    try { return parseYaml(trimmed) as unknown }
    catch {
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) return trimmed.slice(1, -1).split(',').map((item) => item.trim().replace(/^(['"])|(['"])$/g, '')).filter(Boolean)
      return trimmed.replace(/^(['"])|(['"])$/g, '')
    }
  }
  return trimmed
}

function parseFrontmatterFallback(source: string): Record<string, unknown> {
  const metadata: Record<string, unknown> = {}
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  let currentKey = ''
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const top = line.match(/^([A-Za-z_][A-Za-z0-9_-]*):(?:[ \t]*(.*))?$/)
    if (top) {
      const key = top[1]
      const value = top[2] || ''
      currentKey = key
      if (/^[>|][+-]?$/.test(value.trim())) {
        const block: string[] = []
        while (index + 1 < lines.length && (/^\s+\S/.test(lines[index + 1]) || !lines[index + 1].trim())) {
          index += 1
          block.push(lines[index])
        }
        const indents = block.filter((item) => item.trim()).map((item) => item.match(/^\s*/)?.[0].length || 0)
        const indent = indents.length ? Math.min(...indents) : 0
        const content = block.map((item) => item.slice(indent)).join(value.trim().startsWith('>') ? ' ' : '\n').trimEnd()
        metadata[key] = value.trim().startsWith('>') ? content.replace(/\s*\n\s*/g, ' ') : content
      } else if (key === 'tools' && !value.trim()) metadata[key] = []
      else metadata[key] = fallbackScalar(value)
      if (key === 'metadata' && (!metadata.metadata || typeof metadata.metadata !== 'object')) metadata.metadata = {}
      continue
    }
    const nested = line.match(/^\s+([A-Za-z_][A-Za-z0-9_-]*):(?:[ \t]*(.*))?$/)
    if (currentKey === 'metadata' && nested) {
      const target = metadata.metadata as Record<string, unknown>
      target[nested[1]] = fallbackScalar(nested[2] || '')
      continue
    }
    const item = line.match(/^\s+-\s+(.*)$/)
    if (item && Array.isArray(metadata[currentKey])) (metadata[currentKey] as unknown[]).push(fallbackScalar(item[1]))
  }
  return metadata
}

export function parseSkillContent(content: string, target: string, format: 'markdown' | 'json'): SkillDefinition {
  let metadata: Record<string, unknown> = {}
  let prompt = content.trim()
  if (format === 'markdown') {
    const match = content.match(/^\s*---\s*\n([\s\S]*?)\n---\s*\n?/)
    if (match) {
      try {
        const parsed = parseYaml(match[1]) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) metadata = parsed as Record<string, unknown>
      } catch (error) {
        metadata = parseFrontmatterFallback(match[1])
        if (!Object.keys(metadata).length) throw error
      }
      prompt = content.slice(match[0].length).trim()
    }
  } else {
    const parsed = JSON.parse(content) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('JSON 技能清单必须是对象')
    metadata = parsed as Record<string, unknown>
    prompt = String(metadata.prompt || metadata.instructions || metadata.content || '').trim()
  }
  const bodySummary = prompt.split('\n').map((line) => line.replace(/^#+\s*/, '').trim()).find((line) => line && !line.startsWith('---')) || '通用 Agent Skills 技能'
  const rawCategory = String(metadata.category || '自定义')
  const category = categories.includes(rawCategory as typeof categories[number]) ? rawCategory as typeof categories[number] : /dev|code|program/i.test(rawCategory) ? '开发辅助' : /office|document/i.test(rawCategory) ? '办公效率' : /research|knowledge|analysis/i.test(rawCategory) ? '分析研究' : '自定义'
  const nestedMetadata = metadata.metadata && typeof metadata.metadata === 'object' && !Array.isArray(metadata.metadata) ? metadata.metadata as Record<string, unknown> : {}
  const candidate = {
    id: metadataId(metadata.id || metadata.slug, target),
    name: String(metadata.displayName || metadata.name || path.basename(target).replace(/\.(?:md|json)$/i, '')).slice(0, 200),
    description: String(metadata.summary || metadata.description || bodySummary).slice(0, 5000),
    category,
    version: String(metadata.version || nestedMetadata.version || '1.0.0').slice(0, 50),
    prompt,
    tools: normalizeTools(metadata.tools),
    enabled: metadata.enabled !== false,
  }
  const result = skillSchema.safeParse(candidate)
  if (!result.success) throw new Error(`技能格式校验失败：${result.error.issues[0]?.message || '字段无效'}`)
  return { ...result.data, builtin: false }
}

async function copyDirectory(source: string, destination: string, state: { files: number; bytes: number }): Promise<void> {
  await fs.promises.mkdir(destination, { recursive: true, mode: 0o700 })
  const entries = await fs.promises.readdir(source, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.isSymbolicLink() || entry.name === '.DS_Store' || entry.name === '.env' || entry.name.startsWith('.env.') || /(?:\.pem|\.key|id_rsa)/i.test(entry.name)) continue
    if (entry.isDirectory() && ignoredDirectories.has(entry.name)) continue
    state.files += 1
    if (state.files > 5000) throw new Error('技能目录最多支持 5000 个文件')
    const from = path.join(source, entry.name)
    const to = path.join(destination, entry.name)
    if (entry.isDirectory()) await copyDirectory(from, to, state)
    else if (entry.isFile()) {
      const stat = await fs.promises.stat(from)
      state.bytes += stat.size
      if (state.bytes > 500 * 1024 * 1024) throw new Error('技能目录总大小不能超过 500MB')
      await fs.promises.copyFile(from, to)
      await fs.promises.chmod(to, 0o600)
    }
  }
}

async function findEntry(directory: string): Promise<{ name: string; format: 'markdown' | 'json' }> {
  const entries = await fs.promises.readdir(directory)
  const markdown = entries.find((name) => name.toLowerCase() === 'skill.md')
  if (markdown) return { name: markdown, format: 'markdown' }
  const manifest = entries.find((name) => ['skill.json', 'manifest.json'].includes(name.toLowerCase()))
  if (manifest) return { name: manifest, format: 'json' }
  throw new Error('文件夹根目录未找到 SKILL.md、skill.json 或 manifest.json')
}

export async function installSkillFromDirectory(store: Store, directory: string, enrichment: Partial<SkillDefinition> = {}): Promise<SkillDefinition> {
  const entry = await findEntry(directory)
  const entryPath = path.join(directory, entry.name)
  const content = await fs.promises.readFile(entryPath, 'utf8')
  let skill: SkillDefinition
  try { skill = parseSkillContent(content, entryPath, entry.format) }
  catch (error) { throw new Error(`技能解析失败：${error instanceof Error ? error.message : String(error)}`) }
  if (store.getSkills().some((item) => item.id === skill.id && item.builtin)) throw new Error('不能使用内置技能 ID')
  const packageRoot = path.join(store.root, 'skill-packages')
  const destination = path.join(packageRoot, skill.id)
  if (insideRoot(destination, directory)) throw new Error('应用技能库不能位于待导入文件夹内部，请选择其他目录')
  const temporary = `${destination}.${randomUUID()}.tmp`
  const backup = `${destination}.${randomUUID()}.backup`
  let backedUp = false
  let replaced = false
  await fs.promises.rm(temporary, { recursive: true, force: true })
  try {
    await copyDirectory(directory, temporary, { files: 0, bytes: 0 })
    await fs.promises.mkdir(packageRoot, { recursive: true })
    if (fs.existsSync(destination)) {
      await fs.promises.rename(destination, backup)
      backedUp = true
    }
    await fs.promises.rename(temporary, destination)
    replaced = true
    const saved: SkillDefinition = { ...skill, resourcesPath: destination, packageType: 'folder', ...enrichment }
    store.saveSkills([...store.getSkills().filter((item) => item.id !== saved.id), saved])
    if (backedUp) await fs.promises.rm(backup, { recursive: true, force: true }).catch(() => undefined)
    return saved
  } catch (error) {
    await fs.promises.rm(temporary, { recursive: true, force: true }).catch(() => undefined)
    if (replaced) await fs.promises.rm(destination, { recursive: true, force: true }).catch(() => undefined)
    if (backedUp) await fs.promises.rename(backup, destination).catch(() => undefined)
    throw error
  }
}

export async function importSkillPackage(store: Store, target: string, directory: boolean): Promise<SkillDefinition> {
  const stat = await fs.promises.stat(target)
  if (directory && !stat.isDirectory()) throw new Error('请选择技能文件夹')
  if (!directory && !stat.isFile()) throw new Error('请选择技能文件')
  if (!directory && stat.size > 50 * 1024 * 1024) throw new Error('单个技能定义文件不能超过 50MB')
  if (directory) return installSkillFromDirectory(store, target)
  const entry = { name: path.basename(target), format: target.toLowerCase().endsWith('.md') ? 'markdown' as const : 'json' as const }
  if (entry.format === 'json' && !target.toLowerCase().endsWith('.json')) throw new Error('仅支持 SKILL.md、Markdown 或 JSON 技能文件')
  const content = await fs.promises.readFile(target, 'utf8')
  let skill: SkillDefinition
  try { skill = parseSkillContent(content, target, entry.format) }
  catch (error) { throw new Error(`技能解析失败：${error instanceof Error ? error.message : String(error)}`) }
  if (store.getSkills().some((item) => item.id === skill.id && item.builtin)) throw new Error('不能使用内置技能 ID')
  const packageRoot = path.join(store.root, 'skill-packages')
  const destination = path.join(packageRoot, skill.id)
  const temporary = `${destination}.${randomUUID()}.tmp`
  await fs.promises.rm(temporary, { recursive: true, force: true })
  try {
    await fs.promises.mkdir(temporary, { recursive: true, mode: 0o700 })
    await fs.promises.copyFile(target, path.join(temporary, entry.name))
    await fs.promises.mkdir(packageRoot, { recursive: true })
    await fs.promises.rm(destination, { recursive: true, force: true })
    await fs.promises.rename(temporary, destination)
  } catch (error) {
    await fs.promises.rm(temporary, { recursive: true, force: true })
    throw error
  }
  const saved: SkillDefinition = { ...skill, resourcesPath: destination, packageType: 'file' }
  store.saveSkills([...store.getSkills().filter((item) => item.id !== saved.id), saved])
  return saved
}
