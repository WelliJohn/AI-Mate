import { useCallback, useEffect, useMemo, useState } from 'react'
import { BadgeCheck, ChevronLeft, ChevronRight, Download, LoaderCircle, Search, Star, Store } from 'lucide-react'
import type { SkillDefinition, SkillHubItem, SkillHubQuery, SkillHubUpdateInfo } from '@shared/types'
import SkillHubDetail from './SkillHubDetail'

interface Props {
  installed: SkillDefinition[]
  updates: SkillHubUpdateInfo[]
  updating: string[]
  onUpdate: (slugs: string[]) => Promise<void>
  onChange: (skills: SkillDefinition[]) => void
  notify: (message: string, error?: boolean) => void
}

const pageSize = 24
const sortOptions: Array<{ id: NonNullable<SkillHubQuery['sortBy']>; name: string }> = [
  { id: 'score', name: '综合评分' },
  { id: 'downloads', name: '下载量' },
  { id: 'trending', name: '近期飙升' },
  { id: 'updated_at', name: '最近更新' },
]

function formatCount(value: number): string {
  if (value >= 100000000) return `${(value / 100000000).toFixed(1)}亿`
  if (value >= 10000) return `${(value / 10000).toFixed(1)}万`
  return String(value)
}

export default function SkillHubPanel({ installed, updates, updating, onUpdate, onChange, notify }: Props) {
  const [items, setItems] = useState<SkillHubItem[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const [sortBy, setSortBy] = useState<NonNullable<SkillHubQuery['sortBy']>>('score')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [installing, setInstalling] = useState<string | null>(null)
  const [selected, setSelected] = useState<SkillHubItem | null>(null)
  const installedBySlug = useMemo(() => new Map(installed.filter((skill) => skill.hubSlug).map((skill) => [skill.hubSlug as string, skill])), [installed])
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  const load = useCallback(async (next: { page: number; keyword: string; sortBy: SkillHubQuery['sortBy'] }) => {
    setLoading(true)
    setError('')
    try {
      const result = await window.desktop.listSkillHub({ page: next.page, pageSize, keyword: next.keyword, sortBy: next.sortBy })
      setItems(result.items)
      setTotal(result.total)
    } catch (loadError) {
      setError(String(loadError))
      setItems([])
      setTotal(0)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load({ page, keyword, sortBy }) }, [page, keyword, sortBy, load])

  const onSearch = (value: string) => {
    setKeyword(value)
    setPage(1)
  }

  const install = async (item: SkillHubItem) => {
    setInstalling(item.slug)
    try {
      const saved = await window.desktop.installSkillHubSkill(item.slug)
      onChange([...installed.filter((skill) => skill.id !== saved.id), saved])
      notify(`技能「${saved.name}」已安装并启用，可在「自定义」中管理`)
    } catch (installError) {
      notify(String(installError), true)
    } finally {
      setInstalling(null)
    }
  }

  return <div className="skillhub-panel">
    <div className="page-toolbar skill-toolbar">
      <div className="search-box"><Search size={16} /><input value={keyword} onChange={(event) => onSearch(event.target.value)} placeholder="搜索 SkillHub 技能" /></div>
      <div className="skill-filters">
        <select aria-label="排序方式" value={sortBy} onChange={(event) => { setSortBy((event.target.value || 'score') as NonNullable<SkillHubQuery['sortBy']>); setPage(1) }}>{sortOptions.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select>
        <span>共 {total} 个技能</span>
      </div>
    </div>
    {loading ? <div className="loading-state skillhub-loading"><LoaderCircle className="spin" size={24} />正在加载 SkillHub 技能…</div>
      : error ? <div className="skillhub-error"><Store size={26} /><p>无法连接 SkillHub 市场</p><small>{error}</small><button className="secondary-button" onClick={() => void load({ page, keyword, sortBy })}>重新加载</button></div>
        : !items.length ? <div className="skill-empty">没有找到匹配的技能，换个关键词试试。</div>
          : <div className="skillhub-grid">{items.map((item) => {
            const owned = installedBySlug.get(item.slug)
            const update = updates.find((candidate) => candidate.slug === item.slug)
            const busy = installing === item.slug || updating.includes(item.slug)
            return <article className="skillhub-card" key={item.slug} tabIndex={0} role="button" aria-label={`查看 ${item.name} 详情`} onClick={() => setSelected(item)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelected(item) } }}>
              <header className="skillhub-card-head">
                <div className="skillhub-icon">{item.iconUrl ? <img src={item.iconUrl} alt="" loading="lazy" /> : <Store size={22} />}</div>
                <div className="skillhub-meta">
                  <h3 title={item.name}>{item.name}</h3>
                  <span className="skillhub-publisher">{item.publisherVerified && <BadgeCheck size={12} />}{item.publisherName || '社区作者'}</span>
                </div>
              </header>
              <p className="skillhub-desc">{item.description || '暂无简介'}</p>
              <div className="skillhub-stats">
                <span><Star size={12} />{item.score || '—'}</span>
                <span><Download size={12} />{formatCount(item.downloads)}</span>
                <span>v{item.version}</span>
                {item.category && <span className="skillhub-category">{item.category}</span>}
              </div>
              <footer onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                {owned ? <button className={`secondary-button ${update ? 'has-update' : 'installed'}`} disabled={busy || !update} onClick={() => void onUpdate([item.slug])}>{busy ? <LoaderCircle className="spin" size={14} /> : <Download size={14} />}{busy ? '更新中…' : update ? `更新至 v${update.latestVersion}` : '已安装'}</button>
                  : <button className="primary-button" disabled={busy} onClick={() => void install(item)}>{busy ? <LoaderCircle className="spin" size={14} /> : <Download size={14} />}{busy ? '安装中…' : '安装'}</button>}
              </footer>
            </article>
          })}</div>}
    {!loading && !error && totalPages > 1 && <div className="skillhub-pagination">
      <button className="icon-button" disabled={page <= 1 || loading} onClick={() => setPage((current) => Math.max(1, current - 1))} aria-label="上一页"><ChevronLeft size={16} /></button>
      <span>第 {page} / {totalPages} 页</span>
      <button className="icon-button" disabled={page >= totalPages || loading} onClick={() => setPage((current) => Math.min(totalPages, current + 1))} aria-label="下一页"><ChevronRight size={16} /></button>
    </div>}
    {selected && <SkillHubDetail item={selected} owned={installedBySlug.get(selected.slug)} update={updates.find((item) => item.slug === selected.slug)} busy={installing === selected.slug || updating.includes(selected.slug)} onInstall={() => void install(selected)} onUpdate={() => void onUpdate([selected.slug])} onClose={() => setSelected(null)} />}
  </div>
}
