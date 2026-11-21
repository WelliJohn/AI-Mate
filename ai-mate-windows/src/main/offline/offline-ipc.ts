/**
 * 离线模式 IPC：渲染进程通过 window.desktop.offline.* 调用。
 * 所有通道都在主进程处理，渲染进程不直接接触文件系统或本地服务地址。
 */
import { ipcMain } from 'electron'
import type { IpcContext } from '../services/ipc'
import type { OfflineSettings } from './offline-mode'
import type { OfflineHealth } from './types'

export function registerOfflineIpc(context: IpcContext): void {
  const { offlineMode, store } = context

  ipcMain.handle('offline:health', (): OfflineHealth => offlineMode.getHealth())

  ipcMain.handle('offline:probe', async (): Promise<OfflineHealth> => {
    const health = await offlineMode.probeOnce()
    store.audit({ category: 'mode', action: 'offline-manual-probe', detail: { tier: health.tier }, status: 'ok' })
    return health
  })

  ipcMain.handle('offline:settings:get', (): OfflineSettings => offlineMode.getSettings())

  ipcMain.handle('offline:settings:update', async (_event, patch: Partial<OfflineSettings>) =>
    offlineMode.updateSettings(patch))

  ipcMain.handle('offline:model:pull', async (_event, model: string) => {
    await offlineMode.pullModel(model)
    return offlineMode.getHealth()
  })

  ipcMain.handle('offline:kb:list', async () => {
    const rag = offlineMode.getRag()
    return rag.list()
  })

  ipcMain.handle('offline:kb:ingest', async (_event, input: { name: string; text: string; tags?: string[] }) => {
    if (!input || typeof input.name !== 'string' || typeof input.text !== 'string' || !input.text.trim()) {
      throw new Error('待入库文档内容无效')
    }
    if (input.text.length > 5_000_000) throw new Error('单篇本地文档不能超过 500 万字符')
    const doc = await offlineMode.getRag().ingest({ name: input.name, text: input.text, tags: input.tags })
    store.audit({ category: 'rag', action: 'offline-kb-ingest', detail: { documentId: doc.id, name: doc.name, chunks: doc.chunkCount }, status: 'ok' })
    return doc
  })

  ipcMain.handle('offline:kb:remove', async (_event, documentId: string) => {
    const ok = await offlineMode.getRag().remove(documentId)
    store.audit({ category: 'rag', action: 'offline-kb-remove', detail: { documentId }, status: ok ? 'ok' : 'denied' })
    return ok
  })

  /**
   * 本地 RAG 检索。强制要求显式 documentIds 白名单；为空返回空，绝不退化为全库检索。
   * 返回上下文与引用信息，由调用方拼入会话或仅做文档预览。
   */
  ipcMain.handle('offline:kb:retrieve', async (_event, input: { query: string; documentIds: string[]; topK?: number }) => {
    if (!input || typeof input.query !== 'string' || !input.query.trim()) throw new Error('检索词不能为空')
    const rag = offlineMode.getRag()
    const result = await rag.retrieve(input.query, input.documentIds || [], input.topK ?? 6)
    const docs = await rag.list()
    const names = new Map(docs.map((doc) => [doc.id, doc.name]))
    const built = rag.buildContextPrompt(result, names)
    store.audit({ category: 'rag', action: 'offline-kb-retrieve', detail: { documentCount: input.documentIds?.length || 0, hits: result.hits.length, degraded: result.degradedEmbedding }, status: 'ok' })
    return { result, prompt: built.prompt, citations: built.citations }
  })
}
