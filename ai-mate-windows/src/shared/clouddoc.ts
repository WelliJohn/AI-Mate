import type { CloudDocFolder } from './types'

/** 可在客户端直接按文本预览的云文档扩展名（PC 端与 Mac 端保持同一口径）。 */
export const CLOUD_DOC_TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'json', 'jsonl', 'csv', 'tsv', 'log', 'xml', 'yaml', 'yml',
  'ini', 'conf', 'toml', 'html', 'htm', 'css', 'scss', 'less', 'js', 'jsx', 'ts', 'tsx',
  'vue', 'py', 'java', 'go', 'rs', 'c', 'cpp', 'h', 'hpp', 'cs', 'php', 'rb', 'swift',
  'kt', 'sql', 'sh', 'bash', 'bat', 'properties', 'env',
])

export function isCloudDocTextPreviewable(extension: string): boolean {
  return CLOUD_DOC_TEXT_EXTENSIONS.has((extension || '').toLowerCase().replace(/^\./, ''))
}

export interface FlatCloudDocFolder {
  folder: CloudDocFolder
  depth: number
}

/** 判断节点（含其祖先链）是否属于国家标准库根。 */
export function isStandardFolder(folder: CloudDocFolder): boolean {
  return folder.standardRoot === true
}

/**
 * 后端 /folders/tree 同时返回个人权限根、共享库与国家标准库根。
 * 个人权限根只用于继承 ACL，其直属及后代用户目录才计入个人空间；
 * 共享库单独展示，不能让新用户的个人目录看起来非空。
 */
export function splitCloudDocFolders(tree: CloudDocFolder[]): {
  personalTree: CloudDocFolder[]
  standardTree: CloudDocFolder[]
  sharedTree: CloudDocFolder[]
} {
  const personalTree: CloudDocFolder[] = []
  const standardTree: CloudDocFolder[] = []
  const sharedTree: CloudDocFolder[] = []
  for (const folder of tree) {
    if (isStandardFolder(folder)) standardTree.push(folder)
    // 个人根仅承载权限继承，不作为用户目录展示；可见个人目录全部由用户创建。
    else if (folder.ownerUserId != null && folder.parentId == null) personalTree.push(...(folder.children || []))
    else sharedTree.push(folder)
  }
  return { personalTree, standardTree, sharedTree }
}

/** 找到当前账号的个人根目录（ownerUserId 非空且为顶级目录）。 */
export function findPersonalRoot(folders: CloudDocFolder[]): CloudDocFolder | undefined {
  for (const folder of folders) {
    if (!isStandardFolder(folder) && folder.ownerUserId != null && folder.parentId == null) return folder
    const child = findPersonalRoot(folder.children || [])
    if (child) return child
  }
  return undefined
}

/** 找到国家标准库根目录（standardRoot 标记的顶级节点）。 */
export function findStandardRoot(folders: CloudDocFolder[]): CloudDocFolder | undefined {
  for (const folder of folders) {
    if (isStandardFolder(folder)) return folder
    const child = findStandardRoot(folder.children || [])
    if (child) return child
  }
  return undefined
}

/**
 * 按折叠状态把树拍平成带层级的稳定序列；collapsed 为空时全部展开。
 * 与 PC 端 flattenKnowledgeFolders 的折叠口径保持一致（入参为已折叠的 id 集合）。
 */
export function flattenCloudDocFolders(
  folders: CloudDocFolder[],
  collapsed?: ReadonlySet<number>,
  depth = 0,
): FlatCloudDocFolder[] {
  return folders.flatMap((folder) => {
    const current: FlatCloudDocFolder[] = [{ folder, depth }]
    const children = !collapsed || !collapsed.has(folder.id)
      ? flattenCloudDocFolders(folder.children || [], collapsed, depth + 1)
      : []
    return [...current, ...children]
  })
}

export function findCloudDocFolder(folders: CloudDocFolder[], id: number | null | undefined): CloudDocFolder | undefined {
  if (!id) return undefined
  for (const folder of folders) {
    if (folder.id === id) return folder
    const child = findCloudDocFolder(folder.children || [], id)
    if (child) return child
  }
  return undefined
}

/** 收集树内全部目录 id（含子树），用于切换分区时校正选中项。 */
export function collectFolderIds(folders: CloudDocFolder[]): Set<number> {
  const ids = new Set<number>()
  const walk = (nodes: CloudDocFolder[]) => {
    for (const folder of nodes) {
      ids.add(folder.id)
      walk(folder.children || [])
    }
  }
  walk(folders)
  return ids
}
