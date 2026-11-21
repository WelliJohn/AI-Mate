import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Pencil, Trash2 } from 'lucide-react'
import type { CloudDocFolder } from '@shared/types'
import { flattenCloudDocFolders } from '@shared/clouddoc'

interface Props {
  folders: CloudDocFolder[]
  selectedId: number | null
  onSelect: (folder: CloudDocFolder) => void
  /** 折叠状态持久化用的本地存储键；不传则仅内存态。 */
  storageKey?: string
  /** 是否展示重命名/删除等管理操作（个人目录可管理，标准库只读）。 */
  manageable?: boolean
  onRename?: (folder: CloudDocFolder) => void
  onDelete?: (folder: CloudDocFolder) => void
  emptyText?: string
}

function loadCollapsed(storageKey?: string): Set<number> {
  if (!storageKey) return new Set()
  try {
    const raw = window.localStorage.getItem(storageKey)
    const ids = raw ? (JSON.parse(raw) as number[]) : []
    return new Set(Array.isArray(ids) ? ids.filter((id) => Number.isSafeInteger(id)) : [])
  } catch {
    return new Set()
  }
}

/**
 * 可折叠的云文档目录树：
 * - 含子目录的节点显示折叠箭头，叶子节点保留占位以对齐缩进；
 * - 折叠状态默认全部展开，并可持久化到 localStorage；
 * - 管理操作仅在 hover 行内出现，且不允许操作顶级根目录。
 */
export default function FolderTree({
  folders,
  selectedId,
  onSelect,
  storageKey,
  manageable = false,
  onRename,
  onDelete,
  emptyText = '暂无目录',
}: Props) {
  const [collapsed, setCollapsed] = useState<Set<number>>(() => loadCollapsed(storageKey))

  useEffect(() => {
    if (!storageKey) return
    try {
      window.localStorage.setItem(storageKey, JSON.stringify([...collapsed]))
    } catch {
      // 存储不可用时静默降级为内存态。
    }
  }, [collapsed, storageKey])

  // 空集合即全部展开；目录刷新不再覆盖用户已手动折叠的选择。
  const visible = useMemo(() => flattenCloudDocFolders(folders, collapsed), [folders, collapsed])

  const toggle = (id: number) => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  if (!folders.length) {
    return <div className="clouddoc-tree-empty">{emptyText}</div>
  }

  return (
    <>
      {visible.map(({ folder, depth }) => {
        const hasChildren = Boolean(folder.children?.length)
        const isCollapsed = collapsed.has(folder.id)
        return (
          <div key={folder.id} className={`clouddoc-folder-row ${selectedId === folder.id ? 'active' : ''}`}>
            <button
              className="clouddoc-folder-item"
              style={{ paddingLeft: `${10 + depth * 14}px` }}
              title={folder.name}
              onClick={() => onSelect(folder)}
            >
              <span
                className={`clouddoc-folder-toggle ${hasChildren ? '' : 'placeholder'}`}
                role="button"
                aria-label={isCollapsed ? '展开目录' : '收起目录'}
                aria-expanded={!isCollapsed}
                onClick={(event) => {
                  if (!hasChildren) return
                  event.stopPropagation()
                  toggle(folder.id)
                }}
              >
                {hasChildren
                  ? (isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />)
                  : <span className="clouddoc-folder-toggle-dot">·</span>}
              </span>
              <span className="clouddoc-folder-icon">{selectedId === folder.id ? '▣' : '▱'}</span>
              <span className="clouddoc-folder-name">{folder.name}</span>
            </button>
            {manageable && folder.parentId != null && (
              <span className="clouddoc-folder-actions">
                <button title="重命名目录" aria-label="重命名目录" onClick={() => onRename?.(folder)}>
                  <Pencil size={12} />
                </button>
                <button title="删除目录" aria-label="删除目录" onClick={() => void onDelete?.(folder)}>
                  <Trash2 size={12} />
                </button>
              </span>
            )}
          </div>
        )
      })}
    </>
  )
}
