/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { Cable, PlugZap, Server } from 'lucide-react'
import type { CredentialReference, CredentialState, McpServerConfig } from '@shared/types'
import { PageHeader } from '../components/ui'
import ConnectionsManager from '../components/ConnectionsManager'
import { keyStoreName } from '@shared/platform'

interface Props {
  servers: McpServerConfig[]
  onChange: (servers: McpServerConfig[]) => void
  notify: (message: string, error?: boolean) => void
  credentials?: CredentialState[]
  onExpiryChange?: (reference: CredentialReference, expiresAt?: number) => Promise<void>
}

export default function ConnectionsPage({ servers, onChange, notify, credentials, onExpiryChange }: Props) {
  return <div className="page-container">
    <PageHeader eyebrow="OPEN ECOSYSTEM" title="MCP 扩展连接" description="通过 Model Context Protocol 接入企业系统、数据源与第三方工具。" />
    <div className="protocol-banner"><div className="protocol-icon"><Cable size={27} /></div><div><strong>一个开放协议，连接全部工作能力</strong><p>支持本地 stdio 与远程 Streamable HTTP。连接成功后，工具会自动出现在 Agent 的能力列表中。</p></div><span><PlugZap size={15} />MCP Ready</span></div>
    <ConnectionsManager servers={servers} onChange={onChange} notify={notify} credentials={credentials} onExpiryChange={onExpiryChange} />
    <div className="info-banner"><Server size={20} /><div><strong>凭证与网络安全</strong><p>环境变量使用{keyStoreName()}加密，远程连接仅发送显式配置的鉴权头。MCP 工具的参数与结果会记录在本地审计日志中。</p></div></div>
  </div>
}
