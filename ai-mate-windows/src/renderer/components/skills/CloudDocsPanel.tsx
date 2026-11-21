import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BookmarkPlus, ChevronLeft, ChevronRight, Files, FileText, FileSearch, FolderOpen, FolderPlus,
  FolderTree as FolderTreeIcon, Library, LoaderCircle, RefreshCw, Search, Upload,
} from 'lucide-react'
import type {
  CloudDocDocument, CloudDocFolder, CloudDocPage, CloudDocReference, CloudDocSearchHit,
} from '@shared/types'
import {
  findPersonalRoot, findStandardRoot,
  flattenCloudDocFolders, isCloudDocTextPreviewable, splitCloudDocFolders,
} from '@shared/clouddoc'
import { Modal } from '../ui'
import FolderTree from './FolderTree'

interface Props {
  notify: (message: string, error?: boolean) => void
}

type FolderModalState = { mode: 'create'; parentId: number | null } | { mode: 'rename'; id: number }
type Section = 'personal' | 'standard'
type RightTab = 'documents' | 'references' | 'search'

const pageSize = 10

const emptyPage = <T,>(): CloudDocPage<T> => ({ content: [], totalElements: 0, totalPages: 0, number: 0, size: pageSize })

function statusText(status: CloudDocDocument['status']): string {
  if (status === 'READY') return '已就绪'
  if (status === 'PROCESSING') return '加工中'
  return '加工失败'
}

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

/** 转义正文，避免片段中的 HTML 字符破坏高亮渲染。 */
function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] as string)
}

/** 关键词高亮：把命中片段拆成普通文本与 <mark> 高亮段。 */
function highlightHtml(text: string | null | undefined, keyword: string): string {
  if (!text) return ''
  const safe = escapeHtml(text)
  const needle = keyword.trim()
  if (!needle) return safe
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return safe.replace(new RegExp(`(${escaped})`, 'gi'), '<mark>$1</mark>')
}

export default function CloudDocsPanel({ notify }: Props) {
  const [tree, setTree] = useState<CloudDocFolder[]>([])
  const [folderLoading, setFolderLoading] = useState(true)
  const [folderError, setFolderError] = useState('')
  const [section, setSection] = useState<Section>('personal')
  const [rightTab, setRightTab] = useState<RightTab>('documents')
  const [selectedFolderId, setSelectedFolderId] = useState<number | null>(null)
  const [keywordInput, setKeywordInput] = useState('')
  const [keyword, setKeyword] = useState('')
  const [pageIndex, setPageIndex] = useState(0)
  const [docs, setDocs] = useState<CloudDocPage<CloudDocDocument>>(emptyPage)
  const [loading, setLoading] = useState(true)
  const [docsError, setDocsError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [preview, setPreview] = useState<{ doc: CloudDocDocument; text: string | null; loading: boolean; kind?: 'raw' | 'extracted'; truncated?: boolean; error?: string } | null>(null)
  const [moveDoc, setMoveDoc] = useState<CloudDocDocument | null>(null)
  const [moveTarget, setMoveTarget] = useState(0)
  const [folderModal, setFolderModal] = useState<FolderModalState | null>(null)
  const [folderName, setFolderName] = useState('')
  const [saving, setSaving] = useState(false)
  const [referenceDoc, setReferenceDoc] = useState<CloudDocDocument | null>(null)
  const [referenceTarget, setReferenceTarget] = useState(0)
  const [referenceFolderName, setReferenceFolderName] = useState('')
  const [references, setReferences] = useState<CloudDocPage<CloudDocReference>>(emptyPage)
  const [referencesLoading, setReferencesLoading] = useState(false)
  const [referencePage, setReferencePage] = useState(0)
  const [searchInput, setSearchInput] = useState('')
  const [searchKeyword, setSearchKeyword] = useState('')
  const [searchHits, setSearchHits] = useState<CloudDocSearchHit[]>([])
  const [searchTotal, setSearchTotal] = useState(0)
  const [searchPage, setSearchPage] = useState(0)
  const [searchTotalPages, setSearchTotalPages] = useState(0)
  const [searching, setSearching] = useState(false)
  const docsRequest = useRef(0)
  const foldersRequest = useRef(0)
  const referencesRequest = useRef(0)
  const searchRequest = useRef(0)
  const previewRequest = useRef(0)

  const { personalTree, standardTree, sharedTree } = useMemo(() => splitCloudDocFolders(tree), [tree])
  const activeTree = section === 'personal' ? personalTree : standardTree
  const personalFlat = useMemo(() => flattenCloudDocFolders(personalTree), [personalTree])
  const sharedFlat = useMemo(() => flattenCloudDocFolders(sharedTree), [sharedTree])
  const selectedEntry = useMemo(
    () => [...flattenCloudDocFolders(activeTree), ...(section === 'personal' ? sharedFlat : [])]
      .find(({ folder }) => folder.id === selectedFolderId),
    [activeTree, section, sharedFlat, selectedFolderId],
  )
  const isStandard = section === 'standard'
  const isShared = !isStandard && selectedFolderId != null && sharedFlat.some(({ folder }) => folder.id === selectedFolderId)
  const isPersonal = !isStandard && !isShared
  const personalRoot = useMemo(() => findPersonalRoot(tree), [tree])

  const loadFolders = useCallback(async () => {
    const request = ++foldersRequest.current
    setFolderLoading(true)
    setFolderError('')
    try {
      const next = await window.desktop.listCloudDocFolders()
      if (request === foldersRequest.current) setTree(next)
      return next
    } catch (error) {
      if (request === foldersRequest.current) {
        setFolderError(String(error))
        notify(String(error), true)
      }
      return []
    } finally {
      if (request === foldersRequest.current) setFolderLoading(false)
    }
  }, [notify])

  useEffect(() => { void loadFolders() }, [loadFolders])

  const loadDocs = useCallback(async (silent = false) => {
    if ((section === 'standard' || isShared) && selectedFolderId == null) {
      setDocs(emptyPage())
      setLoading(false)
      return
    }
    const request = ++docsRequest.current
    if (!silent) setLoading(true)
    setDocsError('')
    try {
      const page = await window.desktop.listCloudDocDocuments({
        folderId: selectedFolderId ?? undefined,
        keyword,
        page: pageIndex,
        size: pageSize,
        personalOnly: isPersonal,
      })
      if (request !== docsRequest.current) return
      if (pageIndex > 0 && !(page.content || []).length && page.totalElements > 0) {
        setPageIndex(Math.max(0, page.totalPages - 1))
        return
      }
      setDocs({ ...page, content: page.content || [] })
    } catch (error) {
      if (request !== docsRequest.current) return
      setDocsError(String(error))
      if (!silent) notify(String(error), true)
    } finally {
      if (request === docsRequest.current) setLoading(false)
    }
  }, [selectedFolderId, keyword, pageIndex, section, isShared, isPersonal, notify])

  useEffect(() => { void loadDocs() }, [loadDocs])
  useEffect(() => {
    if (rightTab !== 'documents' || !docs.content.some((doc) => doc.status === 'PROCESSING')) return
    const timer = window.setInterval(() => { void loadDocs(true) }, 5000)
    return () => window.clearInterval(timer)
  }, [docs.content, rightTab, loadDocs])

  const loadReferences = useCallback(async () => {
    const request = ++referencesRequest.current
    setReferencesLoading(true)
    try {
      const page = await window.desktop.listCloudDocReferences({ folderId: selectedFolderId ?? undefined, page: referencePage, size: pageSize })
      if (request === referencesRequest.current) setReferences({ ...page, content: page.content || [] })
    } catch (error) {
      if (request === referencesRequest.current) notify(String(error), true)
    } finally {
      if (request === referencesRequest.current) setReferencesLoading(false)
    }
  }, [selectedFolderId, referencePage, notify])

  useEffect(() => {
    if (rightTab === 'references') void loadReferences()
  }, [rightTab, loadReferences])

  const resetContentSearch = () => {
    searchRequest.current += 1
    setSearching(false)
    setSearchHits([])
    setSearchTotal(0)
    setSearchTotalPages(0)
    setSearchKeyword('')
    setSearchPage(0)
  }
  const switchSection = (next: Section) => {
    setSection(next)
    setRightTab('documents')
    setPageIndex(0)
    setReferencePage(0)
    setKeyword('')
    setKeywordInput('')
    resetContentSearch()
    setSelectedFolderId(next === 'standard' ? findStandardRoot(standardTree)?.id ?? null : null)
  }

  const selectFolder = (folder: CloudDocFolder) => {
    const shared = !isStandard && sharedFlat.some((entry) => entry.folder.id === folder.id)
    setSelectedFolderId(folder.id)
    setPageIndex(0)
    setReferencePage(0)
    if (shared) setRightTab('documents')
    if (rightTab === 'search' || shared) resetContentSearch()
  }
  const selectAllDocuments = () => {
    setSection('personal')
    setSelectedFolderId(null)
    setRightTab('documents')
    setPageIndex(0)
    setReferencePage(0)
  }
  const openCreateFolder = () => {
    if (!personalRoot) return notify('个人空间尚未就绪，请刷新后重试', true)
    const parentId = personalFlat.some(({ folder }) => folder.id === selectedFolderId) ? selectedFolderId : personalRoot.id
    setFolderName('')
    setFolderModal({ mode: 'create', parentId })
  }

  const searchByName = () => {
    setPageIndex(0)
    setKeyword(keywordInput.trim())
  }

  const executeContentSearch = useCallback(async (needle: string, requestedPage: number) => {
    if (!needle) return notify('请输入要搜索的正文关键词', true)
    const request = ++searchRequest.current
    setSearching(true)
    try {
      const result = await window.desktop.searchCloudDocContent({
        keyword: needle,
        folderId: selectedFolderId ?? undefined,
        page: requestedPage,
        size: pageSize,
        personalOnly: true,
      })
      if (request !== searchRequest.current) return
      if (requestedPage > 0 && !(result.content || []).length && result.totalElements > 0) {
        void executeContentSearch(needle, Math.max(0, result.totalPages - 1))
        return
      }
      setSearchHits(result.content || [])
      setSearchTotal(result.totalElements)
      setSearchTotalPages(result.totalPages)
      setSearchKeyword(needle)
      setSearchPage(requestedPage)
    } catch (error) {
      if (request !== searchRequest.current) return
      notify(String(error), true)
      setSearchHits([])
      setSearchTotal(0)
    } finally {
      if (request === searchRequest.current) setSearching(false)
    }
  }, [selectedFolderId, notify])

  const submitContentSearch = () => { void executeContentSearch(searchInput.trim(), 0) }
  const changeSearchPage = (next: number) => { void executeContentSearch(searchKeyword, next) }

  const openPreview = async (doc: CloudDocDocument) => {
    const request = ++previewRequest.current
    const rawText = isCloudDocTextPreviewable(doc.extension)
    setPreview({ doc, text: null, loading: true, kind: rawText ? 'raw' : 'extracted' })
    try {
      const result = rawText
        ? await window.desktop.readCloudDocContent(doc.id)
        : await window.desktop.readCloudDocExtractedText(doc.id)
      if (request === previewRequest.current) setPreview({ doc, text: result.text, loading: false, kind: result.kind, truncated: result.truncated })
    } catch (error) {
      if (request === previewRequest.current) setPreview({ doc, text: null, loading: false, kind: rawText ? 'raw' : 'extracted', error: String(error) })
    }
  }
  const closePreview = () => {
    previewRequest.current += 1
    setPreview(null)
  }

  const saveDoc = async (doc: CloudDocDocument): Promise<string> => {
    const target = await window.desktop.downloadCloudDoc(doc.id, doc.originalFilename || doc.title)
    await window.desktop.openCloudDocSaved(target)
    return target
  }

  const download = async (doc: CloudDocDocument) => {
    setBusy(`download-${doc.id}`)
    try {
      await saveDoc(doc)
      notify(`「${doc.title}」已下载并打开`)
    } catch (error) {
      notify(String(error), true)
    } finally {
      setBusy(null)
    }
  }

  const reveal = async (doc: CloudDocDocument) => {
    setBusy(`reveal-${doc.id}`)
    try {
      const target = await window.desktop.downloadCloudDoc(doc.id, doc.originalFilename || doc.title)
      await window.desktop.openCloudDocSaved(target, true)
      notify('已在访达中显示')
    } catch (error) {
      notify(String(error), true)
    } finally {
      setBusy(null)
    }
  }

  const removeDoc = async (doc: CloudDocDocument) => {
    if (!window.confirm(`确定删除云文档“${doc.title}”吗？`)) return
    setBusy(`delete-${doc.id}`)
    try {
      await window.desktop.deleteCloudDoc(doc.id)
      notify('云文档已删除')
      if (pageIndex > 0 && docs.content.length === 1) setPageIndex((page) => Math.max(0, page - 1))
      else await loadDocs()
    } catch (error) {
      notify(String(error), true)
    } finally {
      setBusy(null)
    }
  }

  const upload = async () => {
    const targetFolderId = selectedFolderId
    if (targetFolderId == null) return notify('请先新建或选择一个个人目录，再上传文档', true)
    setBusy('upload')
    try {
      const paths = await window.desktop.pickCloudDocFiles()
      if (!paths.length) return
      const result = await window.desktop.uploadCloudDocs({ folderId: targetFolderId, paths })
      const failureText = result.failures[0] ? `；${result.failures[0].message}` : ''
      notify(`${result.uploaded ? `已上传 ${result.uploaded} 个文档，正在后台加工` : '没有文档上传成功'}${result.failed ? `，${result.failed} 个失败${failureText}` : ''}`, result.failed > 0)
      if (result.uploaded) {
        setPageIndex(0)
        if (pageIndex === 0 && selectedFolderId === targetFolderId) await loadDocs()
      }
    } catch (error) {
      notify(String(error), true)
    } finally {
      setBusy(null)
    }
  }

  const openMove = (doc: CloudDocDocument) => {
    if (!personalFlat.length) return notify('请先创建一个个人目录，再移动文档', true)
    setMoveDoc(doc)
    setMoveTarget(personalFlat.some(({ folder }) => folder.id === doc.folderId) ? doc.folderId : personalFlat[0].folder.id)
  }

  const submitMove = async () => {
    if (!moveDoc || !moveTarget) return
    setBusy('move')
    try {
      await window.desktop.moveCloudDoc(moveDoc.id, moveTarget)
      setMoveDoc(null)
      notify('文档已移动')
      await loadDocs()
    } catch (error) {
      notify(String(error), true)
    } finally {
      setBusy(null)
    }
  }

  const submitFolder = async () => {
    const modal = folderModal
    if (!modal) return
    const name = folderName.trim()
    if (!name) return notify('请输入目录名称', true)
    if (name.length > 200) return notify('目录名称不能超过 200 个字符', true)
    setSaving(true)
    try {
      if (modal.mode === 'create') {
        const created = await window.desktop.createCloudDocFolder({ parentId: modal.parentId, name })
        setFolderModal(null)
        await loadFolders()
        setSelectedFolderId(created.id)
        notify('目录已创建')
      } else {
        await window.desktop.renameCloudDocFolder({ id: modal.id, name })
        setFolderModal(null)
        await loadFolders()
        notify('目录已重命名')
      }
    } catch (error) {
      notify(String(error), true)
    } finally {
      setSaving(false)
    }
  }

  const removeFolder = async (folder: CloudDocFolder) => {
    if (!window.confirm(`确定删除目录“${folder.name}”吗？仅空目录（不含子目录或文档）可以删除。`)) return
    try {
      await window.desktop.deleteCloudDocFolder(folder.id)
      notify('目录已删除')
      await loadFolders()
      if (selectedFolderId === folder.id) setSelectedFolderId(null)
    } catch (error) {
      notify(String(error), true)
    }
  }

  // ---- 国家标准库：引用到个人目录 ----
  const openReference = (doc: CloudDocDocument) => {
    setReferenceDoc(doc)
    setReferenceTarget(personalFlat[0]?.folder.id ?? 0)
    setReferenceFolderName('')
  }

  const createFolderAndReference = async () => {
    if (!referenceDoc || !personalRoot) return
    const name = referenceFolderName.trim()
    if (!name) return notify('请输入要新建的目录名称', true)
    setSaving(true)
    try {
      const created = await window.desktop.createCloudDocFolder({ parentId: personalRoot.id, name })
      await window.desktop.addCloudDocReference(referenceDoc.id, created.id)
      await loadFolders()
      setReferenceDoc(null)
      notify(`已创建「${name}」并完成标准引用`)
    } catch (error) {
      notify(String(error), true)
    } finally {
      setSaving(false)
    }
  }

  const submitReference = async () => {
    if (!referenceDoc || !referenceTarget) return
    setBusy('reference')
    try {
      await window.desktop.addCloudDocReference(referenceDoc.id, referenceTarget)
      setReferenceDoc(null)
      notify('标准文档已引用到我的云文档')
    } catch (error) {
      notify(String(error), true)
    } finally {
      setBusy(null)
    }
  }

  const removeReference = async (reference: CloudDocReference) => {
    if (!window.confirm('确定移除该标准文档引用吗？标准库原文不会被删除。')) return
    try {
      await window.desktop.deleteCloudDocReference(reference.referenceId)
      notify('引用已移除')
      if (referencePage > 0 && references.content.length === 1) setReferencePage((page) => Math.max(0, page - 1))
      else await loadReferences()
    } catch (error) {
      notify(String(error), true)
    }
  }

  const refreshCurrent = async () => {
    await loadFolders()
    if (rightTab === 'references' && isPersonal) await loadReferences()
    else if (rightTab === 'search' && isPersonal) { if (searchKeyword) await executeContentSearch(searchKeyword, searchPage) }
    else await loadDocs()
  }

  return <div className="clouddoc-panel">
    <div className="page-toolbar clouddoc-toolbar">
      {(rightTab === 'documents' || isStandard) ? <div className="search-box">
        <Search size={16} />
        <input
          value={keywordInput}
          onChange={(event) => setKeywordInput(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') searchByName() }}
          placeholder={isStandard ? '搜索标准名称' : isShared ? '搜索当前共享目录文档名称' : '搜索当前个人空间文档名称'}
        />
      </div> : <div className="clouddoc-toolbar-context">{rightTab === 'references' ? '管理引用到个人目录的标准文档' : '检索个人文档与已引用标准的正文'}</div>}
      <div className="clouddoc-actions">
        {isPersonal && <button className="secondary-button" disabled={!personalRoot || saving} onClick={openCreateFolder}><FolderPlus size={15} />新建目录</button>}
        <button className="secondary-button" disabled={loading || referencesLoading || searching} onClick={() => void refreshCurrent()}><RefreshCw size={15} />刷新</button>
        {isPersonal && rightTab === 'documents' && <button className="primary-button" disabled={selectedFolderId == null || busy !== null} onClick={() => void upload()}>
          {busy === 'upload' ? <LoaderCircle className="spin" size={15} /> : <Upload size={15} />}上传文档
        </button>}
      </div>
    </div>

    <div className="clouddoc-layout">
      <aside className="clouddoc-folders">
        <div className="clouddoc-section-switch" role="tablist" aria-label="目录分区">
          <button role="tab" aria-selected={section === 'personal'} className={section === 'personal' ? 'active' : ''} onClick={() => switchSection('personal')}>
            <FolderTreeIcon size={14} />个人目录
          </button>
          <button role="tab" aria-selected={section === 'standard'} className={section === 'standard' ? 'active' : ''} onClick={() => switchSection('standard')}>
            <Library size={14} />国家标准库
          </button>
        </div>
        {!isStandard && <button className={`clouddoc-all-documents ${selectedFolderId == null ? 'active' : ''}`} onClick={selectAllDocuments}><Files size={14} /><span>全部文档</span></button>}
        <div className="clouddoc-folder-list">
          {folderError && <div className="clouddoc-folder-error"><p>目录加载失败，请检查服务后重试。</p><button className="text-button" onClick={() => void loadFolders()}>重新加载目录</button></div>}
          {folderLoading && !tree.length
            ? <div className="clouddoc-tree-empty"><LoaderCircle className="spin" size={18} />正在加载目录…</div>
            : <>
              <div className={isStandard ? 'clouddoc-standard-tree' : 'clouddoc-personal-tree'}>
                <FolderTree
                  folders={activeTree}
                  selectedId={selectedFolderId}
                  onSelect={selectFolder}
                  storageKey={isStandard ? 'clouddoc-collapsed-standard' : 'clouddoc-collapsed-personal'}
                  manageable={!isStandard}
                  onRename={(folder) => { setFolderName(folder.name); setFolderModal({ mode: 'rename', id: folder.id }) }}
                  onDelete={(folder) => void removeFolder(folder)}
                  emptyText={isStandard ? '暂无国家标准库目录' : '还没有自定义目录'}
                />
                {!isStandard && !personalTree.length && !folderError && <div className="clouddoc-first-folder"><FolderOpen size={22} /><p>个人目录由你自行创建和管理</p><button className="secondary-button small" disabled={!personalRoot} onClick={openCreateFolder}><FolderPlus size={13} />新建第一个目录</button></div>}
              </div>
              {!isStandard && sharedTree.length > 0 && <section className="clouddoc-shared-tree" aria-label="共享知识库">
                <header><span>共享知识库</span><small>独立分区 · 只读</small></header>
                <FolderTree
                  folders={sharedTree}
                  selectedId={selectedFolderId}
                  onSelect={selectFolder}
                  storageKey="clouddoc-collapsed-shared"
                  emptyText="暂无共享目录"
                />
              </section>}
            </>}
        </div>
      </aside>

      <section className="clouddoc-list">
        {isPersonal && (
          <div className="clouddoc-right-tabs" role="tablist">
            <button role="tab" aria-selected={rightTab === 'documents'} className={rightTab === 'documents' ? 'active' : ''} onClick={() => setRightTab('documents')}>我的文档</button>
            <button role="tab" aria-selected={rightTab === 'references'} className={rightTab === 'references' ? 'active' : ''} onClick={() => setRightTab('references')}>我的引用</button>
            <button role="tab" aria-selected={rightTab === 'search'} className={rightTab === 'search' ? 'active' : ''} onClick={() => setRightTab('search')}><FileSearch size={13} />全文搜索</button>
          </div>
        )}
        {rightTab === 'search' && isPersonal ? (
          <CloudDocSearchView
            searchInput={searchInput}
            onInputChange={setSearchInput}
            onSubmit={submitContentSearch}
            searching={searching}
            hits={searchHits}
            keyword={searchKeyword}
            total={searchTotal}
            totalPages={searchTotalPages}
            page={searchPage}
            onPageChange={changeSearchPage}
            onPreview={(doc) => void openPreview(doc)}
            highlight={highlightHtml}
          />
        ) : rightTab === 'references' && isPersonal ? (
          <CloudDocReferenceView
            references={references}
            loading={referencesLoading}
            page={referencePage}
            totalPages={references.totalPages}
            onPageChange={setReferencePage}
            onPreview={(doc) => void openPreview(doc)}
            onRemove={(reference) => void removeReference(reference)}
          />
        ) : (
          <CloudDocDocumentView
            isStandard={isStandard}
            isShared={isShared}
            folderName={selectedEntry?.folder.name || (isStandard ? '国家标准库' : '全部文档')}
            total={docs.totalElements}
            totalPages={docs.totalPages}
            page={pageIndex}
            onPageChange={setPageIndex}
            loading={loading}
            error={docsError}
            onRetry={() => void loadDocs()}
            hasPersonalFolder={personalFlat.length > 0 || selectedFolderId != null}
            onCreateFolder={openCreateFolder}
            docs={docs.content}
            busy={busy}
            onPreview={(doc) => void openPreview(doc)}
            onDownload={(doc) => void download(doc)}
            onMove={openMove}
            onDelete={(doc) => void removeDoc(doc)}
            onReference={(doc) => openReference(doc)}
          />
        )}
      </section>
    </div>

    {preview && <Modal title={preview.doc.title} subtitle={preview.doc.originalFilename} wide className="clouddoc-modal" onClose={closePreview}>
      {preview.loading
        ? <div className="loading-state"><LoaderCircle className="spin" size={22} />正在读取文档…</div>
        : preview.error
          ? <div className="empty-state compact clouddoc-preview-error"><FileText size={26} /><p>{preview.error}</p><button className="secondary-button" onClick={() => void openPreview(preview.doc)}>重新读取</button></div>
          : preview.text != null
            ? <>
              {preview.kind === 'extracted' && <p className="clouddoc-modal-tip">PDF / Office 文档展示加工后的正文，原始版式请使用支持的本地应用查看。</p>}
              <pre className="clouddoc-preview-text">{preview.text}</pre>
              {preview.truncated && <p className="clouddoc-preview-truncated">正文较长，当前仅展示前 300 个加工段落。</p>}
            </>
            : <div className="empty-state compact"><FileText size={26} /><p>{preview.doc.status === 'PROCESSING' ? '文档正在加工，完成后即可预览正文' : preview.doc.status === 'FAILED' ? (preview.doc.errorMessage || '文档加工失败，请重新上传') : '暂无可预览的正文内容'}</p></div>}
      <div className="modal-actions">
        {isPersonal && rightTab !== 'references' && <>
          <button className="secondary-button" disabled={busy === `download-${preview.doc.id}`} onClick={() => void download(preview.doc)}>下载并打开</button>
          <button className="secondary-button" disabled={busy === `reveal-${preview.doc.id}`} onClick={() => void reveal(preview.doc)}>在访达中显示</button>
        </>}
        <button className="primary-button" onClick={closePreview}>关闭</button>
      </div>
    </Modal>}

    {moveDoc && <Modal title="移动云文档" subtitle={moveDoc.title} className="clouddoc-modal" onClose={() => setMoveDoc(null)}>
      <div className="clouddoc-field"><label>目标目录</label>
        <select value={moveTarget} onChange={(event) => setMoveTarget(Number(event.target.value))}>
          {personalFlat.map(({ folder, depth }) => <option key={folder.id} value={folder.id}>{'　'.repeat(depth)}{folder.name}</option>)}
        </select>
      </div>
      <div className="modal-actions">
        <button className="secondary-button" onClick={() => setMoveDoc(null)}>取消</button>
        <button className="primary-button" disabled={busy === 'move' || !moveTarget || moveTarget === moveDoc.folderId} onClick={() => void submitMove()}>{busy === 'move' ? '移动中…' : moveTarget === moveDoc.folderId ? '已在当前目录' : '确认移动'}</button>
      </div>
    </Modal>}

    {referenceDoc && <Modal title="引用到我的云文档" subtitle={referenceDoc.title} className="clouddoc-modal" onClose={() => setReferenceDoc(null)}>
      <p className="clouddoc-modal-tip">引用只建立关联，不会复制标准文件，也不提供个人下载。</p>
      {personalFlat.length ? <>
        <div className="clouddoc-field"><label>个人目录</label>
          <select value={referenceTarget} onChange={(event) => setReferenceTarget(Number(event.target.value))}>
            {personalFlat.map(({ folder, depth }) => <option key={folder.id} value={folder.id}>{'　'.repeat(depth)}{folder.name}</option>)}
          </select>
        </div>
        <div className="modal-actions">
          <button className="secondary-button" onClick={() => setReferenceDoc(null)}>取消</button>
          <button className="primary-button" disabled={busy === 'reference' || !referenceTarget} onClick={() => void submitReference()}>{busy === 'reference' ? '引用中…' : '确认引用'}</button>
        </div>
      </> : <>
        <div className="clouddoc-field"><label>先新建一个个人目录</label><input autoFocus value={referenceFolderName} maxLength={200} placeholder="例如：国家标准引用" onChange={(event) => setReferenceFolderName(event.target.value)} /></div>
        <div className="modal-actions">
          <button className="secondary-button" onClick={() => setReferenceDoc(null)}>取消</button>
          <button className="primary-button" disabled={saving || !referenceFolderName.trim()} onClick={() => void createFolderAndReference()}>{saving ? '创建并引用中…' : '新建目录并引用'}</button>
        </div>
      </>}
    </Modal>}

    {folderModal && <Modal title={folderModal.mode === 'create' ? '新建目录' : '重命名目录'} className="clouddoc-modal" onClose={() => setFolderModal(null)}>
      <div className="clouddoc-field"><label>目录名称</label>
        <input autoFocus value={folderName} maxLength={200} placeholder="例如：合同归档" onChange={(event) => setFolderName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void submitFolder() }} />
      </div>
      <div className="modal-actions">
        <button className="secondary-button" onClick={() => setFolderModal(null)}>取消</button>
        <button className="primary-button" disabled={saving} onClick={() => void submitFolder()}>{saving ? '保存中…' : '保存'}</button>
      </div>
    </Modal>}
  </div>
}

interface DocumentViewProps {
  isStandard: boolean
  isShared: boolean
  folderName: string
  total: number
  totalPages: number
  page: number
  onPageChange: (page: number) => void
  loading: boolean
  error: string
  onRetry: () => void
  hasPersonalFolder: boolean
  onCreateFolder: () => void
  docs: CloudDocDocument[]
  busy: string | null
  onPreview: (doc: CloudDocDocument) => void
  onDownload: (doc: CloudDocDocument) => void
  onMove: (doc: CloudDocDocument) => void
  onDelete: (doc: CloudDocDocument) => void
  onReference: (doc: CloudDocDocument) => void
}

function CloudDocDocumentView({ isStandard, isShared, folderName, total, totalPages, page, onPageChange, loading, error, onRetry, hasPersonalFolder, onCreateFolder, docs, busy, onPreview, onDownload, onMove, onDelete, onReference }: DocumentViewProps) {
  return <>
    <header className="clouddoc-list-header">
      <div>
        <h3>{folderName}</h3>
        <span>共 {total} 篇文档{isShared ? ' · 共享目录只读' : ''}</span>
      </div>
    </header>
    <table className="clouddoc-table">
      <thead><tr><th>文档</th><th>状态</th><th>大小</th><th>切片</th><th>更新时间</th><th>操作</th></tr></thead>
      <tbody>
        {!loading && docs.map((doc) => <tr key={doc.id}>
          <td><div className="clouddoc-doc-name"><span className={`clouddoc-ext ext-${doc.extension}`}>{(doc.extension || 'doc').slice(0, 4).toUpperCase()}</span><div><strong title={doc.title}>{doc.title}</strong><small>{doc.originalFilename}</small></div></div></td>
          <td><span className={`clouddoc-status status-${doc.status.toLowerCase()}`} title={doc.status === 'FAILED' ? (doc.errorMessage || '加工失败') : undefined}>{statusText(doc.status)}</span></td>
          <td>{formatSize(doc.fileSize)}</td>
          <td>{doc.chunkCount ?? 0}</td>
          <td>{new Date(doc.updatedAt).toLocaleString('zh-CN')}</td>
          <td><div className="clouddoc-row-actions">
            <button onClick={() => onPreview(doc)}>预览</button>
            {isStandard ? (
              <button onClick={() => onReference(doc)}><BookmarkPlus size={12} />引用</button>
            ) : !isShared ? (<>
              <button disabled={busy === `download-${doc.id}`} onClick={() => onDownload(doc)}>下载</button>
              <button onClick={() => onMove(doc)}>移动</button>
              <button className="danger" disabled={busy === `delete-${doc.id}`} onClick={() => onDelete(doc)}>删除</button>
            </>) : null}
          </div></td>
        </tr>)}
      </tbody>
    </table>
    {error && <div className="clouddoc-inline-error" role="alert"><span>{error}</span><button className="text-button" onClick={onRetry}>重新加载</button></div>}
    {loading
      ? <div className="loading-state"><LoaderCircle className="spin" size={22} />正在读取云文档…</div>
      : docs.length === 0 && !error
        ? <div className="empty-state compact"><FileText size={26} />{isStandard
          ? <p>该标准分类下暂无文档</p>
          : isShared
            ? <p>该共享目录暂无文档</p>
            : hasPersonalFolder
              ? <p>这个目录还没有文档<br />点击右上角「上传文档」添加 PDF、Office 或文本文件</p>
              : <><p>个人目录初始为空<br />先创建目录，再上传或移动文档</p><button className="secondary-button" onClick={onCreateFolder}><FolderPlus size={14} />新建第一个目录</button></>}</div>
        : null}
    {total > pageSize && <div className="clouddoc-pagination">
      <button className="icon-button" disabled={page <= 0 || loading} onClick={() => onPageChange(Math.max(0, page - 1))} aria-label="上一页"><ChevronLeft size={16} /></button>
      <span>第 {page + 1} / {Math.max(1, totalPages)} 页 · 共 {total} 篇</span>
      <button className="icon-button" disabled={page + 1 >= totalPages || loading} onClick={() => onPageChange(page + 1)} aria-label="下一页"><ChevronRight size={16} /></button>
    </div>}
  </>
}

interface ReferenceViewProps {
  references: CloudDocPage<CloudDocReference>
  loading: boolean
  page: number
  totalPages: number
  onPageChange: (page: number) => void
  onPreview: (doc: CloudDocDocument) => void
  onRemove: (reference: CloudDocReference) => void
}

function CloudDocReferenceView({ references, loading, page, totalPages, onPageChange, onPreview, onRemove }: ReferenceViewProps) {
  return <>
    <header className="clouddoc-list-header">
      <div>
        <h3>我的引用</h3>
        <span>共 {references.totalElements} 条标准引用 · 仅保留关联关系，标准原文仅支持在线预览</span>
      </div>
    </header>
    <table className="clouddoc-table">
      <thead><tr><th>标准文档</th><th>大小</th><th>引用时间</th><th>操作</th></tr></thead>
      <tbody>
        {references.content.map((reference) => {
          const doc = reference.document
          return <tr key={reference.referenceId}>
            <td><div className="clouddoc-doc-name"><span className={`clouddoc-ext ext-${doc.extension}`}>{(doc.extension || 'doc').slice(0, 4).toUpperCase()}</span><div><strong title={doc.title}>{doc.title}</strong><small>{doc.originalFilename}</small></div></div></td>
            <td>{formatSize(doc.fileSize)}</td>
            <td>{new Date(reference.referencedAt).toLocaleString('zh-CN')}</td>
            <td><div className="clouddoc-row-actions">
              <button onClick={() => onPreview(doc)}>在线预览</button>
              <button className="danger" onClick={() => onRemove(reference)}>移除引用</button>
            </div></td>
          </tr>
        })}
      </tbody>
    </table>
    {loading
      ? <div className="loading-state"><LoaderCircle className="spin" size={22} />正在读取引用…</div>
      : references.content.length === 0
        ? <div className="empty-state compact"><BookmarkPlus size={26} /><p>还没有标准引用<br />到「国家标准库」选择文档并引用到个人目录</p></div>
        : null}
    {references.totalElements > pageSize && (
      <div className="clouddoc-pagination">
        <button className="icon-button" disabled={page <= 0 || loading} onClick={() => onPageChange(Math.max(0, page - 1))} aria-label="上一页"><ChevronLeft size={16} /></button>
        <span>第 {page + 1} / {Math.max(1, totalPages)} 页</span>
        <button className="icon-button" disabled={page + 1 >= totalPages || loading} onClick={() => onPageChange(page + 1)} aria-label="下一页"><ChevronRight size={16} /></button>
      </div>
    )}
  </>
}

interface SearchViewProps {
  searchInput: string
  onInputChange: (value: string) => void
  onSubmit: () => void
  searching: boolean
  hits: CloudDocSearchHit[]
  keyword: string
  total: number
  totalPages: number
  page: number
  onPageChange: (page: number) => void
  onPreview: (doc: CloudDocDocument) => void
  highlight: (text: string | null | undefined, keyword: string) => string
}

function CloudDocSearchView({ searchInput, onInputChange, onSubmit, searching, hits, keyword, total, totalPages, page, onPageChange, onPreview, highlight }: SearchViewProps) {
  return <>
    <header className="clouddoc-list-header">
      <div>
        <h3>全文内容搜索</h3>
        <span>基于已切片的文档正文检索，能搜到文档里面的内容（不仅是文件名）</span>
      </div>
    </header>
    <div className="clouddoc-search-bar">
      <FileSearch size={16} />
      <input
        value={searchInput}
        onChange={(event) => onInputChange(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter') onSubmit() }}
        placeholder="输入正文关键词，例如：违约责任、验收标准"
      />
      <button className="primary-button" disabled={searching || !searchInput.trim()} onClick={onSubmit}>
        {searching ? <LoaderCircle className="spin" size={15} /> : <Search size={15} />}搜索
      </button>
    </div>
    {keyword && <p className="clouddoc-search-meta">「{keyword}」共匹配 {total} 篇文档</p>}
    <div className="clouddoc-search-results">
      {searching
        ? <div className="loading-state"><LoaderCircle className="spin" size={22} />正在检索文档正文…</div>
        : hits.map((hit) => (
          <button key={hit.document.id} className="clouddoc-search-hit" onClick={() => onPreview(hit.document)}>
            <div className="clouddoc-search-hit-title">
              <span className={`clouddoc-ext ext-${hit.document.extension}`}>{(hit.document.extension || 'doc').slice(0, 4).toUpperCase()}</span>
              <strong dangerouslySetInnerHTML={{ __html: highlight(hit.document.title, keyword) }} />
            </div>
            {hit.snippet && (
              <p className="clouddoc-search-snippet" dangerouslySetInnerHTML={{ __html: highlight(hit.snippet, keyword) }} />
            )}
            <small>{hit.document.originalFilename}{hit.sectionTitle ? ` · ${hit.sectionTitle}` : ''}</small>
          </button>
        ))}
      {!searching && keyword && hits.length === 0 && (
        <div className="empty-state compact"><FileSearch size={26} /><p>没有文档正文包含「{keyword}」</p></div>
      )}
    </div>
    {total > pageSize && (
      <div className="clouddoc-pagination">
        <button className="icon-button" disabled={page <= 0 || searching} onClick={() => onPageChange(Math.max(0, page - 1))} aria-label="上一页"><ChevronLeft size={16} /></button>
        <span>第 {page + 1} / {Math.max(1, totalPages)} 页</span>
        <button className="icon-button" disabled={page + 1 >= totalPages || searching} onClick={() => onPageChange(page + 1)} aria-label="下一页"><ChevronRight size={16} /></button>
      </div>
    )}
  </>
}


