/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MessageContent, tableToCsv, tableToMarkdown, extensionForLanguage } from '../src/renderer/components/MessageContent'
import TaskSteps from '../src/renderer/components/TaskSteps'
import PermissionDialog from '../src/renderer/components/PermissionDialog'
import type { Activity, AgentDefinition, Subtask } from '../src/shared/types'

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

  it('renders only the final answer without inlining reasoning narration', () => {
    const html = renderToStaticMarkup(<MessageContent content={'## 杭州天气\n\n今天小雨转阴。'} reasoning={'我试着通过 IP 查一下位置。'} />)
    expect(html).toContain('<h2>杭州天气</h2>')
    expect(html).toContain('今天小雨转阴。')
    expect(html).not.toContain('我试着通过 IP 查一下位置。')
    expect(html).not.toContain('思考与查询过程')
  })

  it('renders nothing in the main answer area during tool phase', () => {
    const narration = '我先检索一下工作区里的资料。'
    const html = renderToStaticMarkup(<MessageContent content={narration} reasoning="先分析任务" streaming toolPhase />)
    expect(html).toBe('')
    expect(html).not.toContain('markdown-body')
    expect(html).not.toContain(narration)
  })

  it('renders the confirmed final answer in the main markdown body', () => {
    const html = renderToStaticMarkup(<MessageContent content="最终答案" streaming toolPhase={false} />)
    expect(html).toContain('markdown-body')
    expect(html).toContain('最终答案')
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

describe('task steps', () => {
  const agents: AgentDefinition[] = [{ id: 'researcher', name: '研究专家', role: '研究专家', description: '', color: '#6c54d6', skills: [] }]
  const subtasks: Subtask[] = [{
    id: 'sub-1', title: '检索杭州国企招聘', description: '查找财务负责人岗位', agentId: 'researcher', status: 'completed',
  }]
  const activities: Activity[] = [
    { id: 'a1', runId: 'r1', label: '理解任务', kind: 'plan', status: 'completed', createdAt: 1 },
    { id: 'a2', runId: 'r1', label: 'web_fetch', kind: 'tool', status: 'running', detail: 'https://cn.bing.com/search?q=demo', createdAt: 2 },
    { id: 'a3', runId: 'r1', label: '模型返回为空，正在自动重试', kind: 'system', status: 'completed', createdAt: 3 },
  ]

  it('is collapsed by default, shows only the header, and expands on request', () => {
    const collapsed = renderToStaticMarkup(<TaskSteps activities={activities} subtasks={subtasks} agents={agents} running reasoning={'第一步：拆解任务\n\n第二步：核对资料'} />)
    expect(collapsed).toContain('执行步骤')
    expect(collapsed).toContain('is-collapsed')
    expect(collapsed).toContain('aria-expanded="false"')
    // 默认折叠整块：不渲染步骤标题与工具输出
    expect(collapsed).not.toContain('检索杭州国企招聘')
    expect(collapsed).not.toContain('抓取网页资料')
    expect(collapsed).not.toContain('https://cn.bing.com/search?q=demo')
    expect(collapsed).not.toContain('系统状态')
    expect(collapsed).not.toContain('模型返回为空，正在自动重试')

    const expanded = renderToStaticMarkup(<TaskSteps activities={activities} subtasks={subtasks} agents={agents} running reasoning={'第一步：拆解任务\n\n第二步：核对资料'} defaultExpanded />)
    expect(expanded).toContain('is-expanded')
    expect(expanded).toContain('aria-expanded="true"')
    expect(expanded).toContain('检索杭州国企招聘')
    expect(expanded).toContain('抓取网页资料')
    expect(expanded).toContain('查看详情')
    expect(expanded).toContain('拆解任务')
    // 单步详情仍默认折叠
    expect(expanded).not.toContain('https://cn.bing.com/search?q=demo')
  })

  it('renders structured tool call trace with tool name, input and output', () => {
    const traced: Activity[] = [{
      id: 't1', runId: 'r1', label: 'write_file', kind: 'tool', status: 'running', createdAt: 1,
      detail: '正在写入 result.txt',
      toolCall: { tool: 'write_file', input: { path: 'result.txt', content: 'hello' } },
    }]
    // 展开块 + 运行中的最新步骤默认展开，因此 trace 直接可见
    const html = renderToStaticMarkup(<TaskSteps activities={traced} subtasks={[]} agents={agents} running reasoning="" defaultExpanded />)
    expect(html).toContain('写入文件')
    expect(html).toContain('tool-trace-name')
    expect(html).toContain('入参')
    expect(html).toContain('result.txt')
    // 仍在执行，尚无返回结果
    expect(html).not.toContain('返回结果')

    const done: Activity[] = [{
      id: 't2', runId: 'r1', label: 'write_file', kind: 'tool', status: 'completed', createdAt: 2,
      toolCall: { tool: 'write_file', input: { path: 'result.txt' }, output: '已写入 result.txt（5 bytes）', durationMs: 320 },
    }]
    // 展开块中的已完成步骤：显示步骤标题与提示，trace 代码块不直接显示
    const collapsed = renderToStaticMarkup(<TaskSteps activities={done} subtasks={[]} agents={agents} running={false} reasoning="" defaultExpanded />)
    expect(collapsed).toContain('写入文件')
    expect(collapsed).toContain('查看详情')
    expect(collapsed).not.toContain('已写入 result.txt（5 bytes）')
  })

  it('shows progress while running and hides entirely when there are no steps', () => {
    const running = renderToStaticMarkup(<TaskSteps activities={activities} subtasks={[]} agents={agents} running reasoning="" />)
    expect(running).toContain('正在执行…')
    const empty = renderToStaticMarkup(<TaskSteps activities={[]} subtasks={[]} agents={agents} running={false} reasoning="" />)
    expect(empty).toBe('')
  })

  it('keeps the latest step preview in the header even when the block is collapsed', () => {
    const collapsed = renderToStaticMarkup(<TaskSteps activities={activities} subtasks={[]} agents={agents} running reasoning="" />)
    expect(collapsed).toContain('执行步骤')
    // 最新一步是 a2（web_fetch → 抓取网页资料），折叠时只在标题右侧露出提炼文案
    expect(collapsed).toContain('抓取网页资料')
    expect(collapsed).toContain('class="task-steps-latest"')

    const done = renderToStaticMarkup(<TaskSteps activities={activities} subtasks={[]} agents={agents} running={false} reasoning="" />)
    expect(done).toContain('task-steps-latest')
    expect(done).not.toContain('is-running')
  })

  it('truncates the latest step preview to 10 characters with an ellipsis', () => {
    const long: Activity[] = [
      { id: 'l1', runId: 'r1', label: '读取文件', kind: 'tool', status: 'completed', createdAt: 1 },
      { id: 'l2', runId: 'r1', label: '批量提取文档并核对格式与编码', kind: 'tool', status: 'running', createdAt: 2 },
    ]
    const html = renderToStaticMarkup(<TaskSteps activities={long} subtasks={[]} agents={agents} running reasoning="" />)
    // 标题右侧只露出前 10 个字 + …，完整标题保留在 title 属性里
    expect(html).toContain('<span class="task-steps-latest" title="批量提取文档并核对格式与编码">批量提取文档并核对格...</span>')

    const short: Activity[] = [{ id: 's1', runId: 'r1', label: '写入文件', kind: 'tool', status: 'completed', createdAt: 1 }]
    const shortHtml = renderToStaticMarkup(<TaskSteps activities={short} subtasks={[]} agents={agents} running={false} reasoning="" />)
    expect(shortHtml).toContain('<span class="task-steps-latest" title="写入文件">写入文件</span>')
  })

  it('surfaces failed steps but keeps the final answer separate', () => {
    const failed: Activity[] = [{ id: 'f1', runId: 'r1', label: 'read_file', kind: 'tool', status: 'failed', detail: '权限被拒绝', createdAt: 1 }]
    const html = renderToStaticMarkup(<TaskSteps activities={failed} subtasks={[]} agents={agents} running={false} reasoning="" defaultExpanded />)
    expect(html).toContain('部分步骤失败')
    expect(html).toContain('读取文件')
    expect(html).not.toContain('权限被拒绝')
  })
})
