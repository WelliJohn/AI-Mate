/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { BookOpenText, ExternalLink, FolderUp, Import, Scale, ShieldCheck } from 'lucide-react'
import { EXTERNAL_SKILL_SOURCES } from './external-sources'

interface Props {
  notify: (message: string, error?: boolean) => void
  onImport: (directory: boolean) => void
  importing: 'file' | 'folder' | null
}

/**
 * 外部开源技能跳转区。
 * 仅提供 https 外链入口（由主进程 setWindowOpenHandler 统一走系统浏览器打开），
 * 应用内不托管、不镜像任何第三方内容；版权与许可证在卡片与底部声明中如实标注。
 */
export default function ExternalSkillHub({ notify, onImport, importing }: Props) {
  const openExternal = (url: string, name: string): void => {
    if (!url.startsWith('https://')) {
      notify('外部技能地址无效（仅允许 https）', true)
      return
    }
    // target=_blank 触发主进程 setWindowOpenHandler，校验 https 后用系统浏览器打开，应用内不导航。
    window.open(url, '_blank', 'noopener,noreferrer')
    notify(`正在浏览器中打开「${name}」，请在源站下载后回到本页导入`)
  }

  return <section className="external-skillhub" aria-label="外部开源技能目录">
    <div className="external-skillhub-head">
      <div>
        <h2><BookOpenText size={18} />外部开源技能</h2>
        <p>以下为第三方维护的公开技能目录。AI Mate 仅提供跳转入口，不托管其内容；下载后可用本页「导入文件 / 导入文件夹」接入本地。</p>
      </div>
      <div className="external-skillhub-actions">
        <button className="secondary-button" disabled={importing === 'folder'} onClick={() => onImport(true)}><FolderUp size={16} />{importing === 'folder' ? '导入中…' : '导入文件夹'}</button>
        <button className="primary-button" disabled={importing === 'file'} onClick={() => onImport(false)}><Import size={16} />{importing === 'file' ? '导入中…' : '导入文件'}</button>
      </div>
    </div>

    <div className="external-skillhub-grid">
      {EXTERNAL_SKILL_SOURCES.map((source) => (
        <article className="external-skillhub-card" key={source.id}>
          <header>
            <div className="external-skillhub-title">
              <h3>{source.name}</h3>
              <span className="external-skillhub-badge">{source.badge}</span>
            </div>
            <p className="external-skillhub-publisher">维护方：{source.publisher}</p>
          </header>
          <p className="external-skillhub-desc">{source.description}</p>
          <div className="external-skillhub-license" title={source.license}>
            <Scale size={13} /><span>{source.license}</span>
          </div>
          <footer>
            <button className="primary-button" onClick={() => openExternal(source.url, source.name)}>
              <ExternalLink size={14} />前往官方页面
            </button>
          </footer>
        </article>
      ))}
    </div>

    <div className="external-skillhub-legal">
      <ShieldCheck size={15} />
      <div>
        <strong>版权与安全声明</strong>
        <p>
          外部技能的著作权归各自权利人所有，许可证以源仓库 LICENSE 文件为准（Apache-2.0 / source-available 等可能不同），下载与再分发前请自行核对。
          AI Mate 不背书、不担保第三方技能的质量与安全性，导入的技能仅在你本机运行；请仅从上述官方渠道获取，避免使用来源不明的镜像或修改版。
          导入的 SKILL.md / 技能文件夹完全在本地解析，不会上传到任何服务器。
        </p>
      </div>
    </div>
  </section>
}
