/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { useCallback, useEffect, useState } from 'react'
import { ArrowUp, File, FilePlus2, FileText, Folder, FolderOpen, HardDrive, LoaderCircle, MoreHorizontal, Save, X } from 'lucide-react'
import type { FileEntry } from '@shared/types'
import { Modal, PageHeader } from '../components/ui'
import { fileManagerName, joinPath, parentOfPath, baseNameOfPath } from '@shared/platform'

interface Props {
  roots: string[]
  defaultWorkspace: string
  requestedDirectory?: string | null
  onAddRoot: (root: string) => Promise<void>
  notify: (message: string, error?: boolean) => void
}

const textExtensions = ['txt', 'md', 'json', 'js', 'jsx', 'ts', 'tsx', 'css', 'html', 'csv', 'yaml', 'yml', 'xml', 'py', 'toml', 'log']

export default function FilesPage({ roots, defaultWorkspace, requestedDirectory, onAddRoot, notify }: Props) {
  const [directory, setDirectory] = useState(defaultWorkspace)
  const [entries, setEntries] = useState<FileEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<FileEntry | null>(null)
  const [content, setContent] = useState('')
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('未命名.md')
  const [newContent, setNewContent] = useState('')
  const load = useCallback(async (target = directory) => {
    setLoading(true)
    try {
      const result = await window.desktop.listFiles(target)
      setEntries(result.sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'directory' ? -1 : 1))
    } catch (error) { notify(String(error), true) }
    finally { setLoading(false) }
  }, [directory, notify])
  useEffect(() => { void load(directory) }, [directory, load])
  useEffect(() => {
    if (requestedDirectory) {
      setDirectory(requestedDirectory)
      setSelected(null)
    }
  }, [requestedDirectory])
  const open = async (entry: FileEntry) => {
    if (entry.type === 'directory') { setDirectory(entry.path); setSelected(null); return }
    const extension = entry.name.split('.').pop()?.toLowerCase() || ''
    if (!textExtensions.includes(extension)) {
      try { await window.desktop.openPath(entry.path) } catch (error) { notify(String(error), true) }
      return
    }
    try { setContent(await window.desktop.readFile(entry.path)); setSelected(entry) }
    catch (error) { notify(String(error), true) }
  }
  const save = async () => {
    if (!selected) return
    try { await window.desktop.writeFile(selected.path, content); notify('文件已保存'); await load() }
    catch (error) { notify(String(error), true) }
  }
  const create = async () => {
    if (!newName.trim()) return
    try {
      const target = joinPath(directory, newName.trim())
      await window.desktop.writeFile(target, newContent || `# ${newName.replace(/\.[^.]+$/, '')}\n`)
      setCreating(false); setNewContent(''); setNewName('未命名.md')
      notify('文本文件已创建')
      await load()
    } catch (error) { notify(String(error), true) }
  }
  const chooseRoot = async () => {
    const root = await window.desktop.chooseDirectory()
    if (root) { await onAddRoot(root); setDirectory(root); setSelected(null) }
  }
  const parent = parentOfPath(directory)
  const atRoot = parent === directory
  return <div className="page-container files-page">
    <PageHeader eyebrow="LOCAL WORKSPACE" title="工作区文件" description="查看、编辑和打开 Agent 交付物；所有访问均限制在授权目录。" action={<div className="header-actions"><button className="secondary-button" onClick={() => void chooseRoot()}><FolderOpen size={16} />授权目录</button><button className="primary-button" onClick={() => setCreating(true)}><FilePlus2 size={16} />新建文本</button></div>} />
    <div className="file-layout">
      <section className="file-browser">
        <div className="file-location"><HardDrive size={16} /><select value={roots.includes(directory) ? directory : ''} onChange={(event) => { if (event.target.value) setDirectory(event.target.value) }}><option value="">自定义位置</option>{roots.map((root) => <option key={root} value={root}>{baseNameOfPath(root)}</option>)}</select><span title={directory}>{directory}</span>{!roots.includes(directory) && <button className="icon-button" disabled={atRoot} title="返回上级目录" aria-label="返回上级目录" onClick={() => setDirectory(parent)}><ArrowUp size={16} /></button>}</div>
        <div className="file-table-header"><span>名称</span><span>大小</span><span>修改时间</span><span /></div>
        <div className="file-table-body">{loading ? <div className="loading-state"><LoaderCircle className="spin" size={22} />正在读取目录</div> : entries.length === 0 ? <div className="empty-state compact"><Folder size={28} /><p>这个目录还是空的</p></div> : entries.map((entry) => <button className={`file-row ${selected?.path === entry.path ? 'selected' : ''}`} key={entry.path} onDoubleClick={() => void open(entry)} onClick={() => { if (entry.type === 'directory') { setDirectory(entry.path); setSelected(null) } else setSelected(entry) }}>
          <span className="file-name">{entry.type === 'directory' ? <Folder size={18} fill="#e0e7ff" /> : entry.name.endsWith('.md') ? <FileText size={18} /> : <File size={18} />}<span>{entry.name}</span></span><span>{entry.type === 'file' ? formatSize(entry.size) : '—'}</span><span>{new Date(entry.modifiedAt).toLocaleDateString('zh-CN')}</span><span className="row-actions"><MoreHorizontal size={16} /></span>
        </button>)}</div>
        <footer className="file-browser-footer"><span>{entries.length} 个项目</span><span>双击打开 · 文件操作全程本地执行</span></footer>
      </section>
      <aside className={`file-preview ${selected ? 'has-file' : ''}`}>{selected ? <><header><div><FileText size={18} /><span title={selected.path}>{selected.name}</span></div><div><button className="icon-button" title={`在${fileManagerName()}中显示`} onClick={() => void window.desktop.showInFolder(selected.path)}><FolderOpen size={16} /></button><button className="icon-button" onClick={() => setSelected(null)}><X size={16} /></button></div></header>{textExtensions.includes(selected.name.split('.').pop()?.toLowerCase() || '') ? <><textarea value={content} onChange={(event) => setContent(event.target.value)} spellCheck={false} placeholder="选择文件后读取内容" /><footer><button className="secondary-button" onClick={() => void window.desktop.openPath(selected.path)}>外部打开</button><button className="primary-button" onClick={() => void save()}><Save size={15} />保存</button></footer></> : <div className="empty-state compact"><File size={28} /><p>二进制文档请使用外部应用打开</p></div>}</> : <div className="empty-state compact"><FileText size={28} /><p>选择文件查看详情<br />双击文本可直接编辑</p></div>}</aside>
    </div>
    {creating && <Modal title="新建文本文件" subtitle={`保存位置：${directory}`} onClose={() => setCreating(false)}><div className="form-field"><label>文件名</label><input autoFocus value={newName} onChange={(event) => setNewName(event.target.value)} /></div><div className="form-field"><label>初始内容</label><textarea rows={8} value={newContent} onChange={(event) => setNewContent(event.target.value)} placeholder="输入文本或 Markdown 内容" /></div><div className="modal-actions"><button className="secondary-button" onClick={() => setCreating(false)}>取消</button><button className="primary-button" onClick={() => void create()}>创建文件</button></div></Modal>}
  </div>
}

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}
