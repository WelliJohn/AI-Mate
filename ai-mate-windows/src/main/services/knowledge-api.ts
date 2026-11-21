import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CloudDocDocument, CloudDocFolder, CloudDocPage, CloudDocQuery, CloudDocReference, CloudDocSearchResult, CloudDocUploadResult } from '../../shared/types'
import { normalizeAiMateUrls } from './ai-mate'

const JSON_TIMEOUT = 30_000
const CONTENT_TIMEOUT = 60_000
const UPLOAD_TIMEOUT = 120_000
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024
const MAX_UPLOAD_FILES = 10
const ALLOWED_UPLOAD_EXTENSIONS = new Set(['pdf', 'docx', 'doc', 'txt', 'md'])

export class KnowledgeApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = 'KnowledgeApiError'
  }
}

async function withBodyTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([promise, new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new KnowledgeApiError('知识库响应内容超时，请稍后重试')), timeoutMs)
    })])
  } finally { if (timer) clearTimeout(timer) }
}

export function decodeCloudDocText(bytes: ArrayBuffer): string {
  const data = new Uint8Array(bytes)
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data.subarray(2))
  if (data[0] === 0xfe && data[1] === 0xff) {
    const swapped = data.slice(2)
    for (let index = 0; index + 1 < swapped.length; index += 2) [swapped[index], swapped[index + 1]] = [swapped[index + 1], swapped[index]]
    return new TextDecoder('utf-16le').decode(swapped)
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(data) }
  catch { return new TextDecoder('gb18030').decode(data) }
}

/**
 * 由 AI-Mate 服务端地址推导知识库 API 基址：
 * - 本地 docker 主服务 :8080 → 知识库直连端口 :18082/api
 * - 直接指向知识库 :18082 → 原样使用 /api
 * - 其余（PC nginx :8081、生产域名）→ 同源 /kb-api 反向代理
 */
export function knowledgeApiBase(serverUrl: string): string {
  const { apiBase } = normalizeAiMateUrls(serverUrl)
  const url = new URL(apiBase)
  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname)
  if (local && url.port === '8080') return `http://${url.hostname}:18082/api`
  if (url.port === '18082') return `${url.origin}/api`
  const prefix = url.pathname.replace(/\/+$/, '').replace(/\/api$/, '')
  return `${url.origin}${prefix}/kb-api`.replace(/([^:]\/)\/+/g, '$1')
}

export { isCloudDocTextPreviewable } from '../../shared/clouddoc'

async function kbFetch(
  base: string,
  token: string,
  requestPath: string,
  fetcher: typeof fetch,
  init: RequestInit = {},
  timeoutMs = JSON_TIMEOUT,
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetcher(`${base}${requestPath}`, {
      ...init,
      signal: controller.signal,
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, ...(init.headers || {}) },
    })
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw new KnowledgeApiError('知识库请求超时，请稍后重试')
    throw new KnowledgeApiError('无法连接知识库服务，请检查网络和服务状态')
  } finally {
    clearTimeout(timer)
  }
}

async function toError(response: Response): Promise<KnowledgeApiError> {
  if (response.status === 401) return new KnowledgeApiError('登录已失效，请退出后重新登录 AI-Mate', 401)
  let message = ''
  try {
    const body = JSON.parse(await withBodyTimeout(response.text(), JSON_TIMEOUT)) as { message?: string; msg?: string }
    message = body.message || body.msg || ''
  } catch {
    // 非 JSON 错误响应（如代理层），回退到状态码文案。
  }
  return new KnowledgeApiError(message || `知识库请求失败（${response.status}）`, response.status)
}

async function kbJson<T>(
  base: string,
  token: string,
  requestPath: string,
  fetcher: typeof fetch,
  init: RequestInit = {},
  timeoutMs = JSON_TIMEOUT,
): Promise<T> {
  const response = await kbFetch(base, token, requestPath, fetcher, init, timeoutMs)
  if (!response.ok) throw await toError(response)
  const text = await withBodyTimeout(response.text(), JSON_TIMEOUT)
  if (!text) return null as T
  try {
    return JSON.parse(text) as T
  } catch {
    throw new KnowledgeApiError('知识库返回了无法解析的数据')
  }
}

function jsonInit(method: string, body?: unknown): RequestInit {
  return {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  }
}

export async function fetchCloudDocFolders(base: string, token: string, fetcher: typeof fetch = fetch): Promise<CloudDocFolder[]> {
  return kbJson<CloudDocFolder[]>(base, token, '/folders/tree', fetcher)
}

export async function fetchCloudDocDocuments(
  base: string,
  token: string,
  query: CloudDocQuery,
  fetcher: typeof fetch = fetch,
): Promise<CloudDocPage<CloudDocDocument>> {
  const params = new URLSearchParams()
  if (query.folderId != null) params.set('folderId', String(query.folderId))
  if (query.keyword) params.set('keyword', query.keyword)
  if (query.personalOnly) params.set('personalOnly', 'true')
  params.set('page', String(query.page ?? 0))
  params.set('size', String(query.size ?? 10))
  const suffix = params.toString() ? `?${params.toString()}` : ''
  return kbJson<CloudDocPage<CloudDocDocument>>(base, token, `/documents${suffix}`, fetcher)
}

async function fetchContentBytes(
  base: string,
  token: string,
  documentId: number,
  download: boolean,
  fetcher: typeof fetch,
): Promise<ArrayBuffer> {
  const response = await kbFetch(base, token, `/documents/${documentId}/content?download=${download}`, fetcher, {}, CONTENT_TIMEOUT)
  if (!response.ok) throw await toError(response)
  return withBodyTimeout(response.arrayBuffer(), CONTENT_TIMEOUT)
}

export async function readCloudDocContent(base: string, token: string, documentId: number, fetcher: typeof fetch = fetch): Promise<string> {
  const bytes = await fetchContentBytes(base, token, documentId, false, fetcher)
  return decodeCloudDocText(bytes)
}

/** PDF/Office 的标准正文预览：只读取有权限的加工切片，不下载原始二进制文件。 */
export async function readCloudDocExtractedText(
  base: string,
  token: string,
  documentId: number,
  fetcher: typeof fetch = fetch,
): Promise<{ text: string | null; truncated: boolean }> {
  const chunks: Array<{ parentIndex: number; content: string }> = []
  let page = 0
  let totalPages = 1
  while (page < totalPages && page < 3) {
    const result = await kbJson<{ content: Array<{ parentIndex: number; content: string }>; totalPages: number }>(
      base, token, `/documents/${documentId}/chunks?page=${page}&size=100`, fetcher,
    )
    chunks.push(...(result.content || []))
    totalPages = Math.max(0, result.totalPages || 0)
    page += 1
  }
  const text = chunks.sort((a, b) => a.parentIndex - b.parentIndex).map((chunk) => chunk.content).filter(Boolean).join('\n\n').trim()
  return { text: text || null, truncated: page < totalPages }
}

export async function downloadCloudDocFile(
  base: string,
  token: string,
  documentId: number,
  filename: string,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  const bytes = await fetchContentBytes(base, token, documentId, true, fetcher)
  const safe = (filename || `document-${documentId}`).replace(/[<>:"|?*/\\]/g, '-').slice(-120)
  const directory = path.join(os.tmpdir(), 'ai-mate-cloud-docs')
  await fs.promises.mkdir(directory, { recursive: true })
  const target = path.join(directory, `${Date.now()}-${safe}`)
  await fs.promises.writeFile(target, Buffer.from(bytes))
  return target
}

export async function uploadCloudDocFiles(
  base: string,
  token: string,
  folderId: number,
  sources: string[],
  fetcher: typeof fetch = fetch,
): Promise<CloudDocUploadResult> {
  if (!Number.isSafeInteger(folderId) || folderId <= 0) throw new KnowledgeApiError('请选择个人目录')
  if (!sources.length || sources.length > MAX_UPLOAD_FILES) throw new KnowledgeApiError('每次请选择 1～10 个文件')
  const result: CloudDocUploadResult = { uploaded: 0, failed: 0, failures: [] }
  for (const source of sources) {
    try {
      if (typeof source !== 'string' || !source || source.includes('\0')) throw new KnowledgeApiError('上传路径无效')
      const extension = path.extname(source).toLowerCase().replace(/^\./, '')
      if (!ALLOWED_UPLOAD_EXTENSIONS.has(extension)) throw new KnowledgeApiError(`${path.basename(source)} 格式不支持，仅支持 PDF、DOCX、DOC、TXT、MD`)
      const stat = await fs.promises.stat(source)
      if (!stat.isFile()) throw new KnowledgeApiError(`${path.basename(source)} 不是文件`)
      if (stat.size === 0) throw new KnowledgeApiError(`${path.basename(source)} 是空文件`)
      if (stat.size > MAX_UPLOAD_BYTES) throw new KnowledgeApiError(`${path.basename(source)} 超过 50MB 上传上限`)
      const form = new FormData()
      form.append('folderId', String(folderId))
      form.append('file', new Blob([new Uint8Array(await fs.promises.readFile(source))]), path.basename(source))
      form.append('splitStrategy', 'HEADING')
      form.append('chunkSize', '600')
      form.append('chunkOverlap', '80')
      const response = await kbFetch(base, token, '/documents', fetcher, { method: 'POST', body: form }, UPLOAD_TIMEOUT)
      if (!response.ok) throw await toError(response)
      await withBodyTimeout(response.text(), UPLOAD_TIMEOUT)
      result.uploaded += 1
    } catch (error) {
      if (error instanceof KnowledgeApiError && error.status === 401) throw error
      result.failed += 1
      result.failures.push({ path: source, message: error instanceof Error ? error.message : String(error) })
    }
  }
  return result
}

export async function moveCloudDoc(base: string, token: string, documentId: number, folderId: number, fetcher: typeof fetch = fetch): Promise<void> {
  await kbJson(base, token, `/documents/${documentId}/folder`, fetcher, jsonInit('PUT', { folderId }))
}

export async function deleteCloudDoc(base: string, token: string, documentId: number, fetcher: typeof fetch = fetch): Promise<void> {
  await kbJson(base, token, `/documents/${documentId}`, fetcher, jsonInit('DELETE'))
}

export async function createCloudDocFolder(
  base: string,
  token: string,
  input: { parentId: number | null; name: string },
  fetcher: typeof fetch = fetch,
): Promise<CloudDocFolder> {
  return kbJson<CloudDocFolder>(base, token, '/folders', fetcher, jsonInit('POST', { parentId: input.parentId, name: input.name }))
}

export async function renameCloudDocFolder(
  base: string,
  token: string,
  input: { id: number; name: string },
  fetcher: typeof fetch = fetch,
): Promise<CloudDocFolder> {
  return kbJson<CloudDocFolder>(base, token, `/folders/${input.id}`, fetcher, jsonInit('PUT', { name: input.name }))
}

export async function deleteCloudDocFolder(base: string, token: string, id: number, fetcher: typeof fetch = fetch): Promise<void> {
  await kbJson(base, token, `/folders/${id}`, fetcher, jsonInit('DELETE'))
}

export async function addCloudDocReference(
  base: string,
  token: string,
  documentId: number,
  folderId: number,
  fetcher: typeof fetch = fetch,
): Promise<CloudDocReference> {
  if (!Number.isSafeInteger(documentId) || documentId <= 0) throw new KnowledgeApiError('标准文档编号无效')
  if (!Number.isSafeInteger(folderId) || folderId <= 0) throw new KnowledgeApiError('请选择要引用到的个人目录')
  return kbJson<CloudDocReference>(base, token, `/documents/${documentId}/references`, fetcher, jsonInit('POST', { folderId }))
}

export async function fetchCloudDocReferences(
  base: string,
  token: string,
  query: CloudDocQuery,
  fetcher: typeof fetch = fetch,
): Promise<CloudDocPage<CloudDocReference>> {
  const params = new URLSearchParams()
  if (query.folderId != null) params.set('folderId', String(query.folderId))
  if (query.keyword) params.set('keyword', query.keyword)
  params.set('page', String(query.page ?? 0))
  params.set('size', String(query.size ?? 10))
  const suffix = params.toString() ? `?${params.toString()}` : ''
  return kbJson<CloudDocPage<CloudDocReference>>(base, token, `/references${suffix}`, fetcher)
}

export async function deleteCloudDocReference(
  base: string,
  token: string,
  referenceId: number,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  if (!Number.isSafeInteger(referenceId) || referenceId <= 0) throw new KnowledgeApiError('引用编号无效')
  await kbJson(base, token, `/references/${referenceId}`, fetcher, jsonInit('DELETE'))
}

/** 全文内容检索：后端基于切片正文做关键词匹配，返回命中文档与片段。 */
export async function searchCloudDocContent(
  base: string,
  token: string,
  query: { keyword: string; folderId?: number | null; page?: number; size?: number; personalOnly?: boolean },
  fetcher: typeof fetch = fetch,
): Promise<CloudDocSearchResult> {
  const keyword = query.keyword?.trim()
  if (!keyword) throw new KnowledgeApiError('请输入要搜索的内容关键词')
  const params = new URLSearchParams()
  params.set('keyword', keyword)
  if (query.folderId != null) params.set('folderId', String(query.folderId))
  if (query.personalOnly) params.set('personalOnly', 'true')
  params.set('page', String(query.page ?? 0))
  params.set('size', String(query.size ?? 10))
  return kbJson<CloudDocSearchResult>(base, token, `/documents/search?${params.toString()}`, fetcher)
}
