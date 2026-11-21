import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import LoginPage from '../src/renderer/pages/LoginPage'
import type { AppSettings } from '../src/shared/types'

const settings = { cloud: { username: 'alice' } } as AppSettings

function renderLogin() {
  return renderToStaticMarkup(<LoginPage settings={settings} onLogin={async () => undefined} />)
}

describe('product-focused login page', () => {
  it('presents customer-facing capabilities instead of runtime architecture', () => {
    const html = renderLogin()
    expect(html).toContain('不止回答问题')
    expect(html).toContain('智能文档创作')
    expect(html).toContain('数据分析与洞察')
    expect(html).toContain('资料理解与问答')
    expect(html).toContain('团队协作与自动化')
    expect(html).toContain('AI Mate for Windows')
    expect(html).not.toContain('WorkBuddy')
    expect(html).not.toContain('macOS')
    expect(html).not.toContain('AI-Mate 网关')
    expect(html).not.toContain('上游模型')
    expect(html).not.toContain('服务器')
    expect(html).not.toContain('serverUrl')
  })

  it('only asks for account credentials and offers password visibility control', () => {
    const html = renderLogin()
    expect((html.match(/<input/g) || []).length).toBe(2)
    expect(html).toContain('value="alice"')
    expect(html).toContain('type="password"')
    expect(html).toContain('aria-label="显示密码"')
    expect(html).toContain('进入 AI Mate')
  })
})
