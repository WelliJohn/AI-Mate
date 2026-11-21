import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MessageContent, tableToCsv, tableToMarkdown, extensionForLanguage } from '../src/renderer/components/MessageContent'
import PermissionDialog from '../src/renderer/components/PermissionDialog'

describe('message rich blocks', () => {
  it('renders copy and download actions for Markdown tables', () => {
    const html = renderToStaticMarkup(<MessageContent content={'| 问题 | 说明 |\n|---|---|\n| 重复票 | 只能报销一次 |'} />)
    expect(html).toContain('aria-label="复制表格"')
    expect(html).toContain('aria-label="下载表格"')
    expect(html).toContain('<table>')
    expect(html).toContain('只能报销一次')
  })

  it('renders copy and download actions with the code language', () => {
    const html = renderToStaticMarkup(<MessageContent content={'```python\nprint("hello")\n```'} />)
    expect(html).toContain('aria-label="复制代码"')
    expect(html).toContain('aria-label="下载代码"')
    expect(html).toContain('python')
    expect(html).toContain('print(&quot;hello&quot;)')
  })

  it('renders Markdown headings, tables and code blocks in the permission dialog', () => {
    const operation = '## 本机配置说明\n\n| 项目 | 结果 |\n|---|---|\n| requests | 已安装 |\n\n```bash\npython3 scripts/search.py\n```'
    const html = renderToStaticMarkup(<PermissionDialog request={{ id: 'permission', kind: 'operation', target: 'shell_exec', operation, detail: '请核对完整操作' }} onRespond={() => undefined} />)
    expect(html).toContain('<h2>本机配置说明</h2>')
    expect(html).toContain('<table>')
    expect(html).toContain('language-bash')
    expect(html).toContain('aria-label="复制表格"')
    expect(html).toContain('aria-label="下载代码"')
    expect(html).toContain('会话内永久允许')
    expect(html).toContain('本次允许')
    expect(html).toContain('拒绝')
  })

  it('converts table cells to portable Markdown and CSV', () => {
    const rows = [['问题', '说明'], ['重复票', '只能报销一次'], ['金额', '1,245.00']]
    expect(tableToMarkdown(rows)).toBe('| 问题 | 说明 |\n| --- | --- |\n| 重复票 | 只能报销一次 |\n| 金额 | 1,245.00 |')
    expect(tableToCsv(rows)).toBe('"问题","说明"\r\n"重复票","只能报销一次"\r\n"金额","1,245.00"')
  })

  it('chooses safe download extensions for common code languages', () => {
    expect(extensionForLanguage('python')).toBe('py')
    expect(extensionForLanguage('typescript')).toBe('ts')
    expect(extensionForLanguage('unknown')).toBe('txt')
  })
})
