/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import Ajv2020 from 'ajv/dist/2020'
import type { ErrorObject, ValidateFunction } from 'ajv'
import type { AgentId, Attachment, RunEvent, Session, ToolCallRecord, ToolCallTrace } from '../../shared/types'
import type { ModelClient, ModelMessage, ModelStreamEvent, ModelTool, ModelToolCall, ModelUsageHandler } from './model'
import { isContentPolicyError } from './model'
import type { Store } from '../services/store'
import type { McpManager } from '../services/mcp'
import { platformLocalTools, executeLocalTool, normalizeCommandArguments, type LocalFileRecord, type WorkspaceSnapshotCache } from '../tools/local'
import { insideRoot, redactSensitive } from '../services/security'
import { executionProfile } from '../../shared/data'
import { PermissionDeniedError, RuntimePermissionService, type PermissionPrompt } from '../services/runtime-permissions'
import type { AnswerHoldControl } from './stream-message'

const readOnlyTools = new Set(['list_files', 'read_file', 'search_files', 'extract_document', 'ocr_document', 'parse_pdf', 'batch_read_files', 'batch_extract_documents', 'web_fetch'])
const retrievalTools = new Set(['list_files', 'read_file', 'search_files', 'extract_document', 'ocr_document', 'parse_pdf', 'batch_read_files', 'batch_extract_documents', 'web_fetch'])
const schemaAjv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false })
const schemaValidators = new Map<string, ValidateFunction>()

const contentPolicyWebPagePlaceholder = '原始网页内容未通过上游内容安全审核，已省略。请不要重复抓取相同搜索页，不要推测或编造被省略的信息。'

/** 移除触发审核的网页原文并保留工具调用链，返回清理的消息数。 */
export function prepareContentPolicyRetry(messages: ModelMessage[]): number {
  let removed = 0
  for (const message of messages) {
    if (message.role === 'tool' && message.name === 'web_fetch') {
      message.content = contentPolicyWebPagePlaceholder
      removed += 1
    }
  }
  if (removed) messages.push({ role: 'user', content: '部分网页原文因上游内容安全审核无法处理，已从本次上下文移除。请仅依据剩余可靠信息继续，不要重复抓取相同搜索页，不要编造；信息不足时明确说明。' })
  return removed
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(runners)
  return results
}

const writeFileArgumentsSchema = z.object({
  path: z.string().trim().min(1),
  content: z.string(),
  purpose: z.enum(['intermediate', 'result']),
}).strict()

const pythonRunArgumentsSchema = z.object({
  code: z.string().trim().min(1),
  network: z.boolean().optional(),
  cwd: z.string().trim().min(1).optional(),
}).strict()

function validationError(result: { success: false; error: z.ZodError }): string {
  return result.error.issues.map((issue) => `${issue.path.join('.') || '参数'}: ${issue.message}`).join('；')
}

function normalizeWriteFileArguments(input: Record<string, unknown>): { arguments: Record<string, unknown>; error?: string } {
  const candidate = {
    path: input.path ?? input.file_path ?? input.filePath ?? input.filename,
    content: input.content ?? input.file_content ?? input.fileContent ?? input.text ?? input.body,
    purpose: input.purpose ?? 'result',
  }
  const result = writeFileArgumentsSchema.safeParse(candidate)
  if (result.success) return { arguments: result.data }
  return { arguments: candidate, error: validationError(result) }
}

function normalizePythonRunArguments(input: Record<string, unknown>): { arguments: Record<string, unknown>; error?: string } {
  const candidate: Record<string, unknown> = {
    code: input.code ?? input.python ?? input.script ?? input.source,
  }
  const cwd = input.cwd ?? input.workdir ?? input.working_directory
  if (input.network !== undefined) candidate.network = input.network
  if (cwd !== undefined) candidate.cwd = cwd
  const result = pythonRunArgumentsSchema.safeParse(candidate)
  if (result.success) return { arguments: result.data }
  return { arguments: candidate, error: validationError(result) }
}

function schemaError(errors: ErrorObject[] | null | undefined): string {
  return (errors || []).slice(0, 8).map((error) => `${error.instancePath || '/'} ${error.message || '参数无效'}`).join('；') || '参数不符合 Schema'
}

function normalizeOptionalNullArguments(input: Record<string, unknown>, schema: Record<string, unknown>): Record<string, unknown> {
  if (!schema.properties || typeof schema.properties !== 'object' || Array.isArray(schema.properties)) return input
  const properties = schema.properties as Record<string, unknown>
  const required = new Set(Array.isArray(schema.required) ? schema.required : [])
  return Object.fromEntries(Object.entries(input).filter(([key, value]) => value !== null || !(key in properties) || required.has(key)))
}

/** 按 Schema 声明的标量类型收敛模型给出的宽松取值：字符串数字 → number，"true"/"false"/"1"/"0" → boolean。 */
function coerceScalarValue(value: unknown, schema: Record<string, unknown>): unknown {
  // 枚举与常量字段保持原样，交由 Schema 报出可读错误，避免把错误值悄悄改写成别的合法值。
  if (Array.isArray(schema.enum) || schema.const !== undefined) return value
  const types = Array.isArray(schema.type)
    ? schema.type.filter((item): item is string => typeof item === 'string')
    : typeof schema.type === 'string' ? [schema.type] : []
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (types.includes('integer') || types.includes('number')) {
      const numeric = trimmed ? Number(trimmed) : Number.NaN
      if (Number.isFinite(numeric)) {
        // integer 只接受可整除的字符串，避免把 "20.5" 悄悄截断成 20 掩盖模型错误。
        if (types.includes('integer') ? Number.isInteger(numeric) : true) return numeric
      }
    }
    if (types.includes('boolean')) {
      const lowered = trimmed.toLowerCase()
      if (lowered === 'true' || lowered === '1') return true
      if (lowered === 'false' || lowered === '0') return false
    }
    return value
  }
  if (typeof value === 'number' && types.includes('boolean') && (value === 0 || value === 1)) return value === 1
  return value
}

/** 递归按 Schema 收敛对象/数组/标量取值；没有对应 Schema 描述的值原样保留。 */
function coerceBySchema<T>(value: T, schema: unknown): T {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return value
  const spec = schema as Record<string, unknown>
  if (Array.isArray(value)) return value.map((item) => coerceBySchema(item, spec.items)) as T
  if (value && typeof value === 'object') {
    const properties = spec.properties
    if (!properties || typeof properties !== 'object' || Array.isArray(properties)) return value
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => {
      const property = (properties as Record<string, unknown>)[key]
      return [key, property ? coerceBySchema(item, property) : item]
    })) as T
  }
  return coerceScalarValue(value, spec) as T
}

function validateToolArguments(call: ModelToolCall, tool: ModelTool): { arguments: Record<string, unknown>; error?: string } {
  const input: Record<string, unknown> = coerceBySchema(normalizeOptionalNullArguments(call.arguments, tool.inputSchema), tool.inputSchema)
  const normalized: { arguments: Record<string, unknown>; error?: string } = tool.name === 'write_file'
    ? normalizeWriteFileArguments(input)
    : tool.name === 'python_run'
      ? normalizePythonRunArguments(input)
      : tool.name === 'run_command'
        ? { arguments: { ...input, args: normalizeCommandArguments(input.args) } }
        : { arguments: input }
  if (call.argumentError || normalized.error) return { arguments: normalized.arguments, error: call.argumentError || normalized.error }
  const key = JSON.stringify(tool.inputSchema)
  let validate = schemaValidators.get(key)
  try {
    if (!validate) {
      validate = schemaAjv.compile(tool.inputSchema)
      schemaValidators.set(key, validate)
    }
    return validate(normalized.arguments) ? { arguments: normalized.arguments } : { arguments: normalized.arguments, error: schemaError(validate.errors) }
  } catch (error) {
    return { arguments: normalized.arguments, error: `工具 Schema 无效：${error instanceof Error ? error.message : String(error)}` }
  }
}

const webSupportExtensions = new Set(['html', 'htm', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'css', 'scss', 'sass', 'less', 'map'])
const automaticSupportExtensions = new Set([...webSupportExtensions, 'py', 'sh', 'json', 'yaml', 'yml', 'toml', 'xml'])
const primaryDocumentExtensions = new Set(['docx', 'pptx', 'xlsx', 'pdf', 'md', 'txt', 'html'])
const dataSourceExtensions = new Set(['csv', 'xlsx', 'xlsm', 'xls', 'tsv', 'json', 'jsonl', 'xml', 'yaml', 'yml', 'db', 'sqlite', 'sqlite3', 'parquet'])
const scriptExtensions = new Set(['py', 'sh', 'zsh', 'bash', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx'])
const allowedResultExtensions = new Set(['docx', 'pdf', 'md', 'txt', 'xlsx', 'csv', 'pptx', 'json', 'xml', 'cad', 'zip', 'html', 'png'])
const junkExtensions = new Set(['log', 'tmp', 'temp', 'cache', 'bak', 'old', 'swp', 'lock', 'pyc', 'pyo', 'pyd', 'class', 'o', 'obj', 'dmp', 'crdownload'])
const junkFileNames = new Set(['.ds_store', 'thumbs.db', 'desktop.ini', '.localized'])
const intermediateNamePatterns = [
  /(?:^|[_\-.])(?:temp|tmp|cache|backup|bak|old|copy|副本|临时|缓存|备份)(?:[_\-.]|$)/i,
  /^~\$/,
  /\.(?:tmp|temp|cache|bak|old|swp|log)$/i,
]

function extensionOf(file: LocalFileRecord): string {
  return path.extname(file.path).toLowerCase().slice(1)
}

function baseNameOf(file: LocalFileRecord): string {
  return path.basename(file.path).toLowerCase()
}

function isJunkFile(file: LocalFileRecord): boolean {
  if (file.automatic !== true) return false
  const name = baseNameOf(file)
  if (junkFileNames.has(name)) return true
  if (junkExtensions.has(extensionOf(file))) return true
  return intermediateNamePatterns.some((pattern) => pattern.test(path.basename(file.path)))
}

function isProcessScript(file: LocalFileRecord): boolean {
  return file.automatic === true && scriptExtensions.has(extensionOf(file))
}

function isAutomaticDataSource(file: LocalFileRecord): boolean {
  return file.automatic === true && dataSourceExtensions.has(extensionOf(file))
}

function selectDeliverableFiles(files: LocalFileRecord[], workspace: string): LocalFileRecord[] {
  const htmlFiles = files.filter((file) => extensionOf(file) === 'html')
  const entryScore = (file: LocalFileRecord) => {
    const name = baseNameOf(file)
    if (name === 'index.html' || name === 'index.htm') return 0
    if (name === 'main.html' || name === 'app.html') return 1
    return 2
  }
  const entryHtml = [...htmlFiles].sort((a, b) => entryScore(a) - entryScore(b) || path.relative(workspace, a.path).split(path.sep).length - path.relative(workspace, b.path).split(path.sep).length || a.path.localeCompare(b.path))[0]
  const hasPrimaryDocument = files.some((file) => primaryDocumentExtensions.has(extensionOf(file)))
  return files.filter((file) => {
    const extension = extensionOf(file)
    if (!allowedResultExtensions.has(extension)) return false
    if (isJunkFile(file)) return false
    if (entryHtml && webSupportExtensions.has(extension)) return file.path === entryHtml.path
    if (file.automatic && hasPrimaryDocument && automaticSupportExtensions.has(extension)) return false
    if (file.automatic && hasPrimaryDocument && !primaryDocumentExtensions.has(extensionOf(file)) && isAutomaticDataSource(file)) return false
    if (hasPrimaryDocument && isProcessScript(file)) return false
    return true
  })
}

export function summarizeToolResult(result: string): string {
  if (result.length <= 2000) return result
  return `${result.slice(0, 1600)}\n……（中间内容已省略）……\n${result.slice(-400)}`
}

export class ToolExecutor {
  private skillOverrides = new Map<string, string[] | undefined>()
  private runFiles = new Map<string, Map<string, LocalFileRecord>>()
  private snapshotCaches = new Map<string, WorkspaceSnapshotCache>()
  private mcpToolCache = new Map<string, ModelTool[]>()
  private runRoots = new Map<string, string[]>()
  private runReadFiles = new Map<string, string[]>()
  private deferredFiles = new Map<string, Map<string, LocalFileRecord>>()
  private incompleteRuns = new Set<string>()
  private permissions: RuntimePermissionService

  constructor(
    private store: Store,
    private mcp: McpManager,
    private modelFactory: (onUsage?: ModelUsageHandler) => ModelClient,
    private emit: (event: RunEvent) => void,
    permissionPrompt?: PermissionPrompt,
  ) {
    this.permissions = new RuntimePermissionService(permissionPrompt, (entry) => {
      this.store.audit(redactSensitive(entry) as Record<string, unknown>)
    })
  }

  clearSessionPermissions(sessionId: string): void {
    this.permissions.clearSession(sessionId)
  }

  setSkillOverride(runId: string, skillIds?: string[]): void {
    this.skillOverrides.set(runId, skillIds)
  }

  clearSkillOverride(runId: string): void {
    this.skillOverrides.delete(runId)
  }

  setRunRoots(runId: string, roots: string[]): void {
    this.runRoots.set(runId, roots)
  }

  setRunReadFiles(runId: string, files?: string[]): void {
    if (files?.length) this.runReadFiles.set(runId, files)
    else this.runReadFiles.delete(runId)
  }

  isAttachmentOnly(runId: string): boolean {
    return this.runReadFiles.has(runId)
  }

  markManagedFiles(sessionId: string, files: Iterable<string>): void {
    this.permissions.markManagedFiles(sessionId, files)
  }

  clearFiles(runId: string): void {
    this.runFiles.delete(runId)
    this.snapshotCaches.delete(runId)
    this.mcpToolCache.delete(runId)
    this.runRoots.delete(runId)
    this.runReadFiles.delete(runId)
    this.incompleteRuns.delete(runId)
  }

  isRunIncomplete(runId: string): boolean {
    return this.incompleteRuns.has(runId)
  }

  preserveRunFiles(runId: string, sessionId: string): void {
    const retained = this.deferredFiles.get(sessionId) || new Map<string, LocalFileRecord>()
    for (const file of this.runFiles.get(runId)?.values() || []) {
      if (file.purpose === 'intermediate') retained.set(file.path, file)
    }
    this.deferredFiles.set(sessionId, retained)
  }

  private ensureSnapshotCache(runId: string, workspace: string): WorkspaceSnapshotCache {
    let cache = this.snapshotCaches.get(runId)
    if (!cache || cache.workspace !== workspace) {
      cache = { workspace, snapshot: new Map() }
      this.snapshotCaches.set(runId, cache)
    }
    return cache
  }

  private trackFile(runId: string, file: LocalFileRecord): void {
    const files = this.runFiles.get(runId) || new Map<string, LocalFileRecord>()
    const existing = files.get(file.path)
    const purpose = existing?.purpose === 'intermediate' ? 'intermediate' : file.purpose
    files.set(file.path, { ...file, purpose, created: Boolean(existing?.created || file.created) })
    this.runFiles.set(runId, files)
    this.permissions.markManagedFile(runId, file.path)
  }

  private isDeletableProcessFile(file: LocalFileRecord, hasPrimaryDocument: boolean, entryHtmlPresent: boolean): boolean {
    if (file.purpose === 'intermediate') return true
    if (!file.automatic) return false
    if (isJunkFile(file)) return true
    // 网页支持文件（js/css 等）需保留在磁盘以保证 HTML 正常打开，仅从结果列表隐藏
    if (entryHtmlPresent && webSupportExtensions.has(extensionOf(file))) return false
    if (hasPrimaryDocument && isProcessScript(file)) return true
    // 有主文档时，自动生成的数据/配置类过程文件只隐藏不删除，避免误删用户原始资料
    if (hasPrimaryDocument && (automaticSupportExtensions.has(extensionOf(file)) || isAutomaticDataSource(file))) return false
    return false
  }

  private async removeTrackedFile(file: LocalFileRecord, workspace: string, failures: string[]): Promise<boolean> {
    const cleanupRoot = /^\d{4}-\d{2}-\d{2}$/.test(path.basename(workspace)) ? path.dirname(workspace) : workspace
    if (!file.created || !insideRoot(file.path, cleanupRoot)) return false
    try {
      await fs.promises.unlink(file.path)
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') failures.push(`${file.path}: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }

  async finalizeFiles(runId: string, workspace: string, sessionId = runId, preserveIntermediate = this.isRunIncomplete(runId)): Promise<{ files: Attachment[]; removed: number; failures: string[] }> {
    const trackedMap = new Map(this.deferredFiles.get(sessionId) || [])
    for (const file of this.runFiles.get(runId)?.values() || []) trackedMap.set(file.path, file)
    const tracked = [...trackedMap.values()]
    this.runFiles.delete(runId)
    const files: Attachment[] = []
    const candidates: Array<{ file: LocalFileRecord; stat: fs.Stats }> = []
    const failures: string[] = []
    let removed = 0
    const existingTracked: LocalFileRecord[] = []
    for (const file of tracked) {
      try {
        const stat = await fs.promises.lstat(file.path)
        if (!stat.isFile() || stat.isSymbolicLink()) continue
        existingTracked.push(file)
        if (file.purpose === 'intermediate') continue
        if (!file.created) continue
        candidates.push({ file, stat })
      } catch (error) {
        if (file.purpose === 'intermediate' && (error as NodeJS.ErrnoException).code !== 'ENOENT') failures.push(`${file.path}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    const deliverable = new Set(selectDeliverableFiles(candidates.map((candidate) => candidate.file), workspace).map((file) => file.path))
    const hasPrimaryDocument = candidates.some(({ file }) => primaryDocumentExtensions.has(extensionOf(file)))
    const entryHtmlPresent = candidates.some(({ file }) => extensionOf(file) === 'html' && deliverable.has(file.path))
    if (!preserveIntermediate) {
      for (const file of existingTracked) {
        if (file.purpose !== 'intermediate' && deliverable.has(file.path)) continue
        if (this.isDeletableProcessFile(file, hasPrimaryDocument, entryHtmlPresent) && await this.removeTrackedFile(file, workspace, failures)) removed += 1
      }
      this.deferredFiles.delete(sessionId)
    } else {
      const retained = new Map(this.deferredFiles.get(sessionId) || [])
      for (const file of existingTracked) if (file.purpose === 'intermediate') retained.set(file.path, file)
      this.deferredFiles.set(sessionId, retained)
    }
    for (const { file, stat } of candidates) {
      if (!deliverable.has(file.path)) continue
      files.push({ id: randomUUID(), name: path.basename(file.path), path: file.path, size: stat.size, extension: extensionOf(file), createdAt: Date.now() })
    }
    return { files: files.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')), removed, failures }
  }

  async cleanupRunFiles(runId: string, workspace: string): Promise<{ removed: number; failures: string[] }> {
    const tracked = [...(this.runFiles.get(runId)?.values() || [])]
    this.runFiles.delete(runId)
    const failures: string[] = []
    let removed = 0
    for (const file of tracked) {
      if (file.purpose !== 'intermediate' && !(file.automatic && (isJunkFile(file) || isProcessScript(file)))) continue
      if (await this.removeTrackedFile(file, workspace, failures)) removed += 1
    }
    return { removed, failures }
  }

  private activeSkills(runId?: string) {
    const override = runId ? this.skillOverrides.get(runId) : undefined
    return this.store.getSkills().filter((skill) => override ? override.includes(skill.id) : skill.enabled)
  }

  skillInstructions(runId?: string): string {
    const attachmentPolicy = runId && this.runReadFiles.has(runId) ? '本次任务默认只基于用户上传的附件。不要读取、检索或核对工作区中的其他文件；输出目录仅用于保存结果。不要因技能提示中的目录检查、项目检查或资料检索要求而突破此范围。\n' : ''
    return attachmentPolicy + this.activeSkills(runId).map((skill) => `技能「${skill.name}」：${skill.prompt}${skill.resourcesPath ? `\n技能资源目录：${skill.resourcesPath}。需要时使用 read_file 或 extract_document 读取 references 等资源；脚本不会自动执行，只有用户明确允许且开启开发命令时才可运行。` : ''}`).join('\n')
  }

  async availableTools(session: Session, agentId?: AgentId, runId?: string): Promise<ModelTool[]> {
    const enabledTools = new Set(this.activeSkills(runId).flatMap((skill) => skill.tools))
    const roleFilters: Partial<Record<AgentId, Set<string>>> = {
      researcher: new Set(['list_files', 'read_file', 'extract_document', 'ocr_document', 'search_files', 'parse_pdf', 'batch_read_files', 'batch_extract_documents', 'web_fetch']),
      analyst: new Set(['list_files', 'read_file', 'extract_document', 'ocr_document', 'search_files', 'create_document', 'edit_document', 'merge_pdf', 'extract_pdf_pages', 'parse_pdf', 'batch_read_files', 'batch_extract_documents', 'web_fetch']),
      writer: new Set(['list_files', 'read_file', 'extract_document', 'ocr_document', 'write_file', 'generate_qr_code', 'search_files', 'create_document', 'edit_document', 'merge_pdf', 'extract_pdf_pages', 'parse_pdf', 'batch_read_files', 'batch_extract_documents', 'batch_write_files']),
      developer: new Set(['list_files', 'read_file', 'extract_document', 'ocr_document', 'write_file', 'generate_qr_code', 'search_files', 'python_run', 'shell_exec', 'parse_pdf', 'batch_read_files', 'batch_extract_documents', 'batch_write_files']),
      reviewer: new Set(['list_files', 'read_file', 'extract_document', 'ocr_document', 'search_files', 'parse_pdf', 'batch_read_files', 'batch_extract_documents', 'web_fetch']),
    }
    const filter = agentId ? roleFilters[agentId] : undefined
    const attachmentOnly = Boolean(runId && this.runReadFiles.has(runId))
    const local = platformLocalTools().filter((tool) => enabledTools.has(tool.name) && (!filter || filter.has(tool.name)) && (!attachmentOnly || !['list_files', 'search_files'].includes(tool.name)))
    if (agentId === 'coordinator' || agentId === 'reviewer') return local
    const cacheKey = runId || ''
    if (runId) this.ensureSnapshotCache(runId, session.workspace)
    let mcpTools = cacheKey ? this.mcpToolCache.get(cacheKey) : undefined
    if (!mcpTools) {
      const mcp = await this.mcp.getTools(this.store.getMcpServers(), session.workspace)
      mcpTools = mcp.tools
      if (cacheKey) this.mcpToolCache.set(cacheKey, mcpTools)
    }
    return [...local, ...mcpTools]
  }

  private activity(sessionId: string, runId: string, label: string, status: 'running' | 'completed' | 'failed', agentId?: AgentId, detail?: string, activityId = randomUUID(), toolCall?: ToolCallTrace): void {
    const activity = { id: activityId, runId, label, kind: 'tool' as const, status, agentId, detail, toolCall, createdAt: Date.now() }
    if (this.store.getSessions().some((session) => session.id === sessionId)) {
      this.store.updateSession(sessionId, (session) => {
        const log = [...(session.activityLog || [])]
        const index = log.findIndex((item) => item.id === activityId)
        if (index >= 0) log[index] = activity
        else log.push(activity)
        session.activityLog = log.slice(-300)
      })
    }
    this.emit({ type: 'activity', sessionId, runId, activity })
  }

  private prepareToolCall(call: ModelToolCall, tool: ModelTool): ModelToolCall {
    const normalized = validateToolArguments(call, tool)
    return { ...call, arguments: normalized.arguments, argumentError: normalized.error, rawArguments: normalized.error ? call.rawArguments : undefined }
  }

  async run(session: Session, runId: string, initialMessages: ModelMessage[], tools: ModelTool[], signal: AbortSignal, agentId?: AgentId, onStream?: (event: ModelStreamEvent) => void, onUsage?: ModelUsageHandler, holdControl?: AnswerHoldControl): Promise<string> {
    const messages = [...initialMessages]
    const settings = this.store.getSettings()
    const profile = executionProfile(session.executionMode)
    // 用户设置的步数上限即硬上限，不再按模式改写，避免“选了快速却仍跑满 150 步”。
    const maxSteps = Math.max(1, Math.floor(settings.maxSteps))
    const parallelLimit = profile.parallelToolCalls
    const knownTools = new Set(tools.map((tool) => tool.name))
    const toolDefinitions = new Map(tools.map((tool) => [tool.name, tool]))
    let previousSignature = ''
    let consecutiveRepeats = 0
    let retrievalCalls = 0
    let completenessChecked = false
    let contentPolicyRecovered = false
    const completeModel = async (inputMessages: ModelMessage[], inputTools: ModelTool[] = tools) => {
      try {
        return await this.modelFactory(onUsage).complete(inputMessages, inputTools, signal, false, profile.timeoutMs, onStream, session.executionMode)
      } catch (error) {
        if (contentPolicyRecovered || !isContentPolicyError(error) || !prepareContentPolicyRetry(inputMessages)) throw error
        contentPolicyRecovered = true
        this.activity(session.id, runId, '部分网页内容触发上游审核，正在移除后恢复', 'running', agentId, '已省略网页原文，禁止重复抓取相同页面并要求不得编造')
        return this.modelFactory(onUsage).complete(inputMessages, inputTools, signal, false, profile.timeoutMs, onStream, session.executionMode)
      }
    }

    for (let step = 0; step < maxSteps; step += 1) {
      if (signal.aborted) throw new Error('任务已取消')
      let completion = await completeModel(messages)
      if (!completion.toolCalls.length && !completion.content.trim()) {
        let recovered = false
        for (let attempt = 0; attempt < profile.emptyRetries; attempt += 1) {
          if (signal.aborted) throw new Error('任务已取消')
          this.activity(session.id, runId, '模型返回为空，正在自动重试', 'running', agentId, `第 ${attempt + 1} 次空结果重试`)
          messages.push({ role: 'user', content: '上一次回复没有任何内容。请基于已有信息重新输出完整答复；若任务已完成就直接给出最终结果，不要返回空内容。' })
          completion = await completeModel(messages)
          messages.pop()
          if (completion.toolCalls.length || completion.content.trim()) { recovered = true; break }
        }
        if (!recovered) throw new Error('模型多次返回空结果，请稍后重试，或在设置中切换模型 / 调整模型参数')
      }
      if (!completion.toolCalls.length) {
        const needsVerification = profile.retrievalVerifyThreshold > 0 && retrievalCalls >= profile.retrievalVerifyThreshold && step < Math.floor(maxSteps * 0.6) && !completenessChecked
        if (!needsVerification) return completion.content
        completenessChecked = true
        this.activity(session.id, runId, '正在核对信息完整性', 'running', agentId, '确认检索充分后给出最终答复')
        // 校核模型可能先给一版初步答案再补检索；让流式层把本轮内容压入思考区，避免主回答区“先输出再清空”
        holdControl?.holdAnswer()
        const prompt: ModelMessage = { role: 'user', content: '在给出最终答复前，请核对是否已获取回答用户问题所需的全部关键信息。如果还有未覆盖的来源、遗漏的要点或不确定之处，请继续调用工具补充检索，不要急于总结；确认信息充分、完整后，再输出可直接使用的最终答复。' }
        const verification = await completeModel([...messages, prompt])
        if (verification.toolCalls.length) {
          // 还要补检索：初步答案归档到思考区，主回答区保持干净
          holdControl?.archiveHeldAnswer()
          messages.push(prompt)
          completion = verification
        } else {
          // 校核直接定稿：把保持期缓冲提升为正式答案上屏
          holdControl?.commitHeldAnswer()
          return verification.content.trim() ? verification.content : completion.content
        }
      }
      const toolCalls: ModelToolCall[] = []
      for (const call of completion.toolCalls) {
        const definition = toolDefinitions.get(call.name)
        toolCalls.push(definition ? this.prepareToolCall(call, definition) : call)
      }
      messages.push({
        role: 'assistant',
        content: completion.content || null,
        tool_calls: toolCalls.map((call) => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.rawArguments || JSON.stringify(call.arguments) } })),
      })
      const batches: Array<{ call: ModelToolCall; repeated: boolean }[]> = []
      let currentBatch: Array<{ call: ModelToolCall; repeated: boolean }> = []
      for (const call of toolCalls) {
        const signature = `${call.name}:${JSON.stringify(call.arguments)}`
        consecutiveRepeats = signature === previousSignature ? consecutiveRepeats + 1 : 1
        previousSignature = signature
        const entry = { call, repeated: call.name !== 'write_file' && consecutiveRepeats > 2 }
        const parallelSafe = readOnlyTools.has(call.name) || call.name.startsWith('mcp__')
        if (!parallelSafe) {
          if (currentBatch.length) { batches.push(currentBatch); currentBatch = [] }
          batches.push([entry])
        } else {
          currentBatch.push(entry)
          if (currentBatch.length >= parallelLimit) { batches.push(currentBatch); currentBatch = [] }
        }
      }
      if (currentBatch.length) batches.push(currentBatch)
      for (const batch of batches) {
        const results = await mapWithConcurrency(batch, parallelLimit, (entry) => this.executeToolCall(session, runId, entry.call, signal, agentId, entry.repeated, knownTools))
        batch.forEach((entry, index) => {
          const result = results[index]
          if (retrievalTools.has(entry.call.name)) retrievalCalls += 1
          const resultLimit = ['python_run', 'shell_exec', 'run_command', 'web_fetch'].includes(entry.call.name) ? 1024 * 1024 : 100000
          messages.push({ role: 'tool', tool_call_id: entry.call.id, name: entry.call.name, content: result.slice(0, resultLimit) })
        })
      }
    }
    this.incompleteRuns.add(runId)
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const instruction = attempt === 0 ? '请基于已有结果给出最终答复，明确列出尚未获取的信息和未完成事项，不要编造未检索到的内容，不再调用工具。' : '上一次没有返回总结。请直接基于已有结果输出最终答复，明确信息缺口，不再调用工具，不要返回空内容。'
      const final = await completeModel([...messages, { role: 'user', content: `工具步骤已达到上限 ${maxSteps} 次。${instruction}` }], [])
      if (final.content.trim()) return final.content
    }
    throw new Error(`已达到当前 Agent 的 ${maxSteps} 次工具调用上限，模型连续两次未返回总结，请拆分任务后重试`)
  }

  private async executeToolCall(session: Session, runId: string, call: ModelToolCall, signal: AbortSignal, agentId: AgentId | undefined, repeated: boolean, knownTools: Set<string>): Promise<string> {
    const settings = this.store.getSettings()
    const record: ToolCallRecord = { id: call.id, name: call.name, arguments: call.arguments, status: 'running', startedAt: Date.now() }
    const activityId = randomUUID()
    const safeInput = settings.redactPII ? redactSensitive(call.arguments) : call.arguments
    const runningTrace: ToolCallTrace = { tool: call.name, input: safeInput }
    this.activity(session.id, runId, call.name, 'running', agentId, this.toolSummary(call.name, call.arguments), activityId, runningTrace)
    let result: string
    try {
      if (signal.aborted) throw new Error('任务已取消')
      if (repeated) throw new Error('相同操作已连续重复多次，本次已跳过。请根据前面的结果继续；如果还需要操作，请调整参数，不要重复相同请求')
      if (call.argumentError) throw new Error(`${call.argumentError}，请重新调用 ${call.name} 并严格提供符合 Schema 的 JSON 对象参数`)
      if (!knownTools.has(call.name)) throw new Error('该工具未在当前技能或角色中启用')
      const resourceRoots = this.activeSkills(runId).map((skill) => skill.resourcesPath).filter((root): root is string => Boolean(root))
      const roots = [session.workspace, ...(this.runRoots.get(runId) || [])]
      const permission = await this.permissions.authorize(session, call, roots, settings.allowShell, this.isAttachmentOnly(runId), resourceRoots)
      if (call.name.startsWith('mcp__')) result = await this.mcp.callTool(call.name, call.arguments)
      else {
        result = await executeLocalTool(call.name, call.arguments, {
          workspace: session.workspace,
          roots: permission.roots,
          readFiles: this.runReadFiles.get(runId),
          readResourceRoots: resourceRoots,
          sandboxReadOnlyRoots: permission.sandboxReadOnlyRoots,
          allowShell: settings.allowShell,
          allowHighRisk: permission.allowHighRisk,
          fullAccess: permission.fullAccess,
          documentFontScale: settings.documentFontScale,
          dependencyRoot: path.join(session.workspace, '.aimate', 'dependencies'),
          signal,
          onFile: (file) => this.trackFile(runId, file),
          snapshotCache: this.snapshotCaches.get(runId),
        })
      }
      record.status = 'completed'
      record.result = result
      const doneTrace: ToolCallTrace = {
        tool: call.name,
        input: safeInput,
        output: summarizeToolResult(result),
        durationMs: Date.now() - record.startedAt,
      }
      this.activity(session.id, runId, call.name, 'completed', agentId, summarizeToolResult(result), activityId, doneTrace)
    } catch (error) {
      result = error instanceof PermissionDeniedError ? `权限拒绝：${error.message}，本次操作未执行。请向用户说明未获授权，不要声称操作已完成。` : `工具执行失败：${error instanceof Error ? error.message : String(error)}`
      record.status = 'failed'
      record.result = result
      const failedTrace: ToolCallTrace = {
        tool: call.name,
        input: safeInput,
        output: summarizeToolResult(result),
        durationMs: Date.now() - record.startedAt,
      }
      this.activity(session.id, runId, call.name, 'failed', agentId, summarizeToolResult(result), activityId, failedTrace)
      if (signal.aborted || /任务已取消/.test(result)) throw new Error('任务已取消')
    } finally {
      record.duration = Date.now() - record.startedAt
      this.store.audit({
        sessionId: session.id,
        runId,
        agentId: agentId || 'agent',
        tool: call.name,
        arguments: settings.redactPII ? redactSensitive(call.arguments) : call.arguments,
        status: record.status,
        duration: record.duration,
        result: String(settings.redactPII ? redactSensitive(record.result || '') : record.result || '').slice(0, 2000),
      })
    }
    return result
  }

  private toolSummary(name: string, args: Record<string, unknown>): string {
    if (typeof args.path === 'string') return args.path
  if (typeof args.filename === 'string') return args.filename
  if (name === 'batch_read_files' || name === 'batch_extract_documents') return `批量处理 ${Array.isArray(args.paths) ? args.paths.length : 0} 个文件`
  if (name === 'batch_write_files') return `批量写入 ${Array.isArray(args.files) ? args.files.length : 0} 个文件`
  if (name === 'python_run') return `python -c ${String(args.code ?? '')}`.slice(0, 300)
  if (name === 'shell_exec') return String(args.command ?? '').slice(0, 300)
  if (name === 'run_command') return `${String(args.command)} ${normalizeCommandArguments(args.args).join(' ')}`.slice(0, 300)
    return JSON.stringify(redactSensitive(args)).slice(0, 300)
  }
}
