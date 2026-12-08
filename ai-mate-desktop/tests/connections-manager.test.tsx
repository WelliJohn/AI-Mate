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
import ConnectionsManager from '../src/renderer/components/ConnectionsManager'
import type { McpServerConfig } from '../src/shared/types'

const servers: McpServerConfig[] = [
  { id: 's1', name: '企业知识库', transport: 'http', url: 'https://example.com/mcp', enabled: true, status: 'connected', toolCount: 3, env: {} },
  { id: 's2', name: '未验证服务', transport: 'stdio', command: 'npx', enabled: false, status: 'disconnected', env: {} },
]

function render() {
  return renderToStaticMarkup(
    <ConnectionsManager servers={servers} onChange={() => undefined} notify={() => undefined} credentials={[]} />,
  )
}

describe('MCP connection management', () => {
  it('marks connections that have never been verified with an unverified badge', () => {
    const html = render()
    expect(html).toContain('企业知识库')
    expect(html).toContain('未验证服务')
    // 已连接的 s1 不显示未验证角标，未连接的 s2 显示。
    expect(html).toContain('未验证')
    const cardForUnverified = html.split('未验证服务')[1] || ''
    expect(cardForUnverified).toContain('未验证')
  })

  it('exposes a test-connection entry on every saved card', () => {
    const html = render()
    expect(html).toContain('测试连接')
  })

  it('renders the empty state with a guided configuration action', () => {
    const html = renderToStaticMarkup(
      <ConnectionsManager servers={[]} onChange={() => undefined} notify={() => undefined} credentials={[]} />,
    )
    expect(html).toContain('还没有扩展连接')
    expect(html).toContain('配置连接')
  })
})
