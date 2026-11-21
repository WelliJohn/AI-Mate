import os from 'node:os'
import path from 'node:path'
import { dialog, ipcMain, safeStorage, shell } from 'electron'
import type { CloudDocQuery } from '../../shared/types'
import {
  KnowledgeApiError,
  addCloudDocReference,
  createCloudDocFolder,
  deleteCloudDoc,
  deleteCloudDocFolder,
  deleteCloudDocReference,
  downloadCloudDocFile,
  fetchCloudDocDocuments,
  fetchCloudDocFolders,
  fetchCloudDocReferences,
  knowledgeApiBase,
  moveCloudDoc,
  readCloudDocContent,
  readCloudDocExtractedText,
  renameCloudDocFolder,
  searchCloudDocContent,
  uploadCloudDocFiles,
} from './knowledge-api'
import type { Store } from './store'
import type { IpcContext } from './ipc'

export { knowledgeApiBase, KnowledgeApiError } from './knowledge-api'

interface KbSession {
  base: string
  token: string
}

function cloudDocSession(store: Store): KbSession {
  const settings = store.getSettings()
  if (!settings.cloud.loggedInAt || !settings.cloud.tokenEncrypted) {
    throw new KnowledgeApiError('请先登录 AI-Mate，再使用云文档', 401)
  }
  if (!safeStorage.isEncryptionAvailable()) throw new KnowledgeApiError('系统安全存储（DPAPI）当前不可用，无法读取云端凭证')
  try {
    const token = safeStorage.decryptString(Buffer.from(settings.cloud.tokenEncrypted, 'base64'))
    return { base: knowledgeApiBase(settings.cloud.serverUrl), token }
  } catch {
    throw new KnowledgeApiError('云端凭证无法读取，请退出后重新登录')
  }
}

export function registerKnowledgeIpc(context: IpcContext): void {
  const { store } = context
  ipcMain.handle('clouddoc:folders', () => {
    const session = cloudDocSession(store)
    return fetchCloudDocFolders(session.base, session.token)
  })
  ipcMain.handle('clouddoc:documents', (_event, query: CloudDocQuery) => {
    const session = cloudDocSession(store)
    return fetchCloudDocDocuments(session.base, session.token, query || {})
  })
  ipcMain.handle('clouddoc:content', (_event, documentId: number) => {
    if (!Number.isSafeInteger(documentId) || documentId <= 0) throw new KnowledgeApiError('文档编号无效')
    const session = cloudDocSession(store)
    return readCloudDocContent(session.base, session.token, documentId).then((text) => ({ text, kind: 'raw' }))
  })
  ipcMain.handle('clouddoc:extracted-text', (_event, documentId: number) => {
    if (!Number.isSafeInteger(documentId) || documentId <= 0) throw new KnowledgeApiError('文档编号无效')
    const session = cloudDocSession(store)
    return readCloudDocExtractedText(session.base, session.token, documentId).then((result) => ({ ...result, kind: 'extracted' }))
  })
  ipcMain.handle('clouddoc:download', (_event, documentId: number, filename: string) => {
    if (!Number.isSafeInteger(documentId) || documentId <= 0) throw new KnowledgeApiError('文档编号无效')
    const session = cloudDocSession(store)
    return downloadCloudDocFile(session.base, session.token, documentId, String(filename || ''))
  })
  ipcMain.handle('clouddoc:upload', (_event, input: { folderId: number; paths: string[] }) => {
    if (!input || !Number.isSafeInteger(input.folderId) || input.folderId <= 0 || !Array.isArray(input.paths)
      || !input.paths.length || input.paths.length > 10 || input.paths.some((source) => typeof source !== 'string')) {
      throw new KnowledgeApiError('每次请选择 1～10 个有效文件和个人目录')
    }
    const session = cloudDocSession(store)
    return uploadCloudDocFiles(session.base, session.token, input.folderId, input.paths)
  })
  ipcMain.handle('clouddoc:move', (_event, documentId: number, folderId: number) => {
    const session = cloudDocSession(store)
    return moveCloudDoc(session.base, session.token, documentId, folderId)
  })
  ipcMain.handle('clouddoc:delete', (_event, documentId: number) => {
    const session = cloudDocSession(store)
    return deleteCloudDoc(session.base, session.token, documentId)
  })
  ipcMain.handle('clouddoc:folder:create', (_event, input: { parentId: number | null; name: string }) => {
    if (!input || typeof input.name !== 'string' || !input.name.trim()) throw new KnowledgeApiError('请输入目录名称')
    const session = cloudDocSession(store)
    return createCloudDocFolder(session.base, session.token, { parentId: input.parentId ?? null, name: input.name.trim() })
  })
  ipcMain.handle('clouddoc:folder:rename', (_event, input: { id: number; name: string }) => {
    if (!input || !Number.isSafeInteger(input.id) || typeof input.name !== 'string' || !input.name.trim()) {
      throw new KnowledgeApiError('请输入目录名称')
    }
    const session = cloudDocSession(store)
    return renameCloudDocFolder(session.base, session.token, { id: input.id, name: input.name.trim() })
  })
  ipcMain.handle('clouddoc:folder:delete', (_event, id: number) => {
    if (!Number.isSafeInteger(id) || id <= 0) throw new KnowledgeApiError('目录编号无效')
    const session = cloudDocSession(store)
    return deleteCloudDocFolder(session.base, session.token, id)
  })
  ipcMain.handle('clouddoc:pick-files', async () => {
    if (process.argv.includes('--smoke-test') && process.env.AIMATE_SMOKE_CLOUD_FILES) {
      const paths = JSON.parse(process.env.AIMATE_SMOKE_CLOUD_FILES) as unknown
      if (!Array.isArray(paths) || paths.some((file) => typeof file !== 'string')) throw new KnowledgeApiError('冒烟文件配置无效')
      return paths
    }
    const win = context.getWindow()
    if (!win) throw new Error('应用窗口尚未就绪')
    const result = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '支持的云文档', extensions: ['pdf', 'doc', 'docx', 'txt', 'md'] },
      ],
    })
    return result.canceled ? [] : result.filePaths
  })
  ipcMain.handle('clouddoc:open-saved', async (_event, filePath: string, reveal?: boolean) => {
    // 只允许操作本模块写入的下载目录，避免成为任意路径的打开入口。
    const root = path.join(os.tmpdir(), 'ai-mate-cloud-docs')
    const resolved = path.resolve(String(filePath || ''))
    if (!resolved.startsWith(root + path.sep)) throw new KnowledgeApiError('文件路径无效')
    if (reveal) {
      shell.showItemInFolder(resolved)
      return
    }
    const error = await shell.openPath(resolved)
    if (error) throw new KnowledgeApiError(error)
  })
  ipcMain.handle('clouddoc:reference:add', (_event, documentId: number, folderId: number) => {
    if (!Number.isSafeInteger(documentId) || documentId <= 0) throw new KnowledgeApiError('标准文档编号无效')
    if (!Number.isSafeInteger(folderId) || folderId <= 0) throw new KnowledgeApiError('请选择要引用到的个人目录')
    const session = cloudDocSession(store)
    return addCloudDocReference(session.base, session.token, documentId, folderId)
  })
  ipcMain.handle('clouddoc:reference:list', (_event, query: CloudDocQuery) => {
    const session = cloudDocSession(store)
    return fetchCloudDocReferences(session.base, session.token, query || {})
  })
  ipcMain.handle('clouddoc:reference:delete', (_event, referenceId: number) => {
    if (!Number.isSafeInteger(referenceId) || referenceId <= 0) throw new KnowledgeApiError('引用编号无效')
    const session = cloudDocSession(store)
    return deleteCloudDocReference(session.base, session.token, referenceId)
  })
  ipcMain.handle('clouddoc:search', (_event, query: { keyword: string; folderId?: number | null; page?: number; size?: number }) => {
    if (!query || typeof query.keyword !== 'string' || !query.keyword.trim()) {
      throw new KnowledgeApiError('请输入要搜索的内容关键词')
    }
    const session = cloudDocSession(store)
    return searchCloudDocContent(session.base, session.token, query)
  })
}
