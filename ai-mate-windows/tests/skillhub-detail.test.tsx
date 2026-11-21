import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import SkillHubDetail from '../src/renderer/components/skills/SkillHubDetail'
import type { SkillDefinition, SkillHubItem } from '../src/shared/types'

const item: SkillHubItem = {
  slug: 'weekly-report',
  name: '智能周报',
  description: '读取工作区资料并生成结构化周报。',
  version: '2.1.0',
  category: '办公效率',
  downloads: 12345,
  stars: 88,
  score: 96,
  publisherName: 'AI Mate 团队',
  publisherVerified: true,
  homepage: 'https://example.com/skills/weekly-report',
  updatedAt: 1794021767562,
}

describe('SkillHub detail', () => {
  it('renders marketplace metadata and the install action', () => {
    const html = renderToStaticMarkup(<SkillHubDetail item={item} busy={false} onInstall={() => undefined} onUpdate={() => undefined} onClose={() => undefined} />)
    expect(html).toContain('智能周报')
    expect(html).toContain('读取工作区资料并生成结构化周报。')
    expect(html).toContain('v2.1.0')
    expect(html).toContain('1.2万')
    expect(html).toContain('AI Mate 团队')
    expect(html).toContain('已认证')
    expect(html).toContain('weekly-report')
    expect(html).toContain('https://example.com/skills/weekly-report')
    expect(html).toContain('安装技能')
  })

  it('shows the installed version and available update action', () => {
    const owned = { id: 'local', version: '2.0.0' } as SkillDefinition
    const html = renderToStaticMarkup(<SkillHubDetail item={item} owned={owned} update={{ slug: item.slug, name: item.name, installedVersion: '2.0.0', latestVersion: '2.1.0', updatedAt: item.updatedAt }} busy={false} onInstall={() => undefined} onUpdate={() => undefined} onClose={() => undefined} />)
    expect(html).toContain('本机版本')
    expect(html).toContain('v2.0.0')
    expect(html).toContain('更新至 v2.1.0')
  })
})
