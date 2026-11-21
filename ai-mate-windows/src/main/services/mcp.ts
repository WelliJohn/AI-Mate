import { safeStorage } from 'electron'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { ModelTool } from '../agent/model'
import type { McpServerConfig } from '../../shared/types'

interface Connection {
  client: Client
  aliases: Map<string, string>
}

interface McpManagerHooks {
  onSuccess?: (server: McpServerConfig) => void
  onError?: (server: McpServerConfig, error: unknown) => void
}

export class McpManager {
  private connections = new Map<string, Connection>()

  constructor(private hooks: McpManagerHooks = {}) {}

  async connect(input: McpServerConfig, workspace: string): Promise<Connection> {
    const existing = this.connections.get(input.id)
    if (existing) return existing
    if (!input.enabled) throw new Error('MCP 服务未启用')
    const env = Object.fromEntries(Object.entries(input.env || {}).map(([key, value]) => {
      if (!value.startsWith('safe:')) return [key, value]
      if (!safeStorage.isEncryptionAvailable()) throw new Error('系统安全存储不可用，无法读取 MCP 凭证')
      return [key, safeStorage.decryptString(Buffer.from(value.slice(5), 'base64'))]
    }))
    const server = { ...input, env }
    const client = new Client({ name: 'ai-mate', version: '1.0.0' }, { capabilities: {} })
    if (server.transport === 'stdio') {
      if (!server.command?.trim()) throw new Error('stdio MCP 服务必须配置启动命令')
      const transport = new StdioClientTransport({ command: server.command, args: server.args || [], env: { ...getDefaultEnvironment(), ...server.env }, cwd: workspace, stderr: 'ignore' })
      await client.connect(transport)
    } else {
      if (!server.url || !/^https?:\/\//.test(server.url)) throw new Error('HTTP MCP 服务必须配置有效 URL')
      const headers = Object.fromEntries(Object.entries(server.env || {}).filter(([key]) => /authorization|api[_-]?key|token/i.test(key)))
      const transport = new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers } })
      await client.connect(transport)
    }
    const listed = await client.listTools()
    const aliases = new Map<string, string>()
    const serverPart = server.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 16)
    for (const tool of listed.tools) {
      const toolPart = tool.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32)
      aliases.set(`mcp__${serverPart}__${toolPart}`, tool.name)
    }
    const connection = { client, aliases }
    this.connections.set(server.id, connection)
    return connection
  }

  async getTools(servers: McpServerConfig[], workspace: string): Promise<{ tools: ModelTool[]; statuses: Map<string, McpServerConfig> }> {
    const tools: ModelTool[] = []
    const statuses = new Map<string, McpServerConfig>()
    await Promise.all(servers.map(async (server) => {
      if (!server.enabled) {
        statuses.set(server.id, { ...server, status: 'disconnected', toolCount: 0 })
        return
      }
      try {
        const connection = await this.connect(server, workspace)
        const listed = await connection.client.listTools()
        const byOriginalName = new Map(listed.tools.map((tool) => [tool.name, tool]))
        for (const [alias, originalName] of connection.aliases) {
          const tool = byOriginalName.get(originalName)
          if (!tool) continue
          tools.push({ name: alias, description: `[${server.name}] ${tool.description || originalName}`, inputSchema: (tool.inputSchema || { type: 'object', properties: {} }) as Record<string, unknown> })
        }
        statuses.set(server.id, { ...server, status: 'connected', toolCount: listed.tools.length, error: undefined })
        this.hooks.onSuccess?.(server)
      } catch (error) {
        this.hooks.onError?.(server, error)
        statuses.set(server.id, { ...server, status: 'error', error: error instanceof Error ? error.message : String(error) })
      }
    }))
    return { tools, statuses }
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<string> {
    for (const connection of this.connections.values()) {
      const originalName = connection.aliases.get(name)
      if (!originalName) continue
      const result = await connection.client.callTool({ name: originalName, arguments: args })
      if (result.isError) throw new Error(`MCP 工具执行失败：${JSON.stringify(result.content).slice(0, 2000)}`)
      if (result.structuredContent) return JSON.stringify(result.structuredContent).slice(0, 100000)
      const content = (result.content || []) as Array<{ type: string; text?: string }>
      return content.map((item) => item.type === 'text' ? item.text : JSON.stringify(item)).join('\n').slice(0, 100000)
    }
    throw new Error('MCP 工具不可用或连接已断开')
  }

  async test(server: McpServerConfig, workspace: string): Promise<McpServerConfig> {
    await this.disconnect(server.id)
    const connection = await this.connect({ ...server, enabled: true }, workspace)
    const tools = await connection.client.listTools()
    return { ...server, status: 'connected', toolCount: tools.tools.length, error: undefined }
  }

  async disconnect(id: string): Promise<void> {
    const connection = this.connections.get(id)
    this.connections.delete(id)
    if (connection) await connection.client.close().catch(() => undefined)
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.connections.keys()].map((id) => this.disconnect(id)))
  }
}
