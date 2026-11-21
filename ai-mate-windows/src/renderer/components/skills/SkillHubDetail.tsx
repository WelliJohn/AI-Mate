import { BadgeCheck, Download, ExternalLink, LoaderCircle, Star, Store } from 'lucide-react'
import type { SkillDefinition, SkillHubItem, SkillHubUpdateInfo } from '@shared/types'
import { Modal } from '../ui'

function formatCount(value: number): string {
  if (value >= 100000000) return `${(value / 100000000).toFixed(1)}亿`
  if (value >= 10000) return `${(value / 10000).toFixed(1)}万`
  return String(value)
}

function formatDate(value: number): string {
  if (!value) return '未提供'
  return new Date(value < 1000000000000 ? value * 1000 : value).toLocaleDateString('zh-CN')
}

export default function SkillHubDetail({ item, owned, update, busy, onInstall, onUpdate, onClose }: { item: SkillHubItem; owned?: SkillDefinition; update?: SkillHubUpdateInfo; busy: boolean; onInstall: () => void; onUpdate: () => void; onClose: () => void }) {
  return <Modal title={item.name} subtitle={`SkillHub · v${item.version}`} onClose={onClose} wide className="skillhub-detail-modal">
    <div className="skillhub-detail">
      <header className="skillhub-detail-hero"><div className="skillhub-icon">{item.iconUrl ? <img src={item.iconUrl} alt="" /> : <Store size={28} />}</div><div><h3>{item.name}</h3><span className="skillhub-publisher">{item.publisherVerified && <BadgeCheck size={14} />}{item.publisherName || '社区作者'}{item.publisherVerified && ' · 已认证'}</span></div></header>
      <section><h4>技能介绍</h4><p className="skillhub-detail-description">{item.description || '暂无简介'}</p></section>
      <div className="skillhub-detail-stats"><div><span>当前版本</span><strong>v{item.version}</strong></div><div><span>下载量</span><strong><Download size={14} />{formatCount(item.downloads)}</strong></div><div><span>综合评分</span><strong><Star size={14} />{item.score || '—'}</strong></div><div><span>收藏</span><strong>{formatCount(item.stars)}</strong></div></div>
      <section className="skillhub-detail-meta"><h4>发布信息</h4><dl><div><dt>技能标识</dt><dd>{item.slug}</dd></div><div><dt>分类</dt><dd>{item.category || '未分类'}</dd></div><div><dt>最近更新</dt><dd>{formatDate(item.updatedAt)}</dd></div>{owned && <div><dt>本机版本</dt><dd>v{owned.version}</dd></div>}{item.homepage && <div><dt>项目主页</dt><dd><a href={item.homepage} target="_blank" rel="noreferrer">{item.homepage}<ExternalLink size={12} /></a></dd></div>}</dl></section>
      <div className="modal-actions"><button className="secondary-button" onClick={onClose}>关闭</button>{owned ? <button className={`secondary-button ${update ? 'has-update' : 'installed'}`} disabled={busy || !update} onClick={onUpdate}>{busy ? <LoaderCircle className="spin" size={14} /> : <Download size={14} />}{busy ? '更新中…' : update ? `更新至 v${update.latestVersion}` : '已安装'}</button> : <button className="primary-button" disabled={busy} onClick={onInstall}>{busy ? <LoaderCircle className="spin" size={14} /> : <Download size={14} />}{busy ? '安装中…' : '安装技能'}</button>}</div>
    </div>
  </Modal>
}
