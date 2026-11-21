import { useState } from 'react'
import { CheckCircle2, CircleAlert, Globe2, Pencil, Plug, PlugZap, Plus, Server, TerminalSquare, Trash2, X } from 'lucide-react'
import type { CredentialReference, CredentialState, McpServerConfig } from '@shared/types'
import { credentialId } from '@shared/credentials'
import { Modal, Toggle } from './ui'
import CredentialFields from './CredentialFields'

interface Props {
  servers: McpServerConfig[]
  onChange: (servers: McpServerConfig[]) => void
  notify: (message: string, error?: boolean) => void
  embedded?: boolean
  credentials?: CredentialState[]
  onExpiryChange?: (reference: CredentialReference, expiresAt?: number) => Promise<void>
}

const blank = (): McpServerConfig => ({ id: '', name: '', transport: 'stdio', command: 'npx', args: [], url: '', env: {}, enabled: true, status: 'disconnected' })

export default function ConnectionsManager({ servers, onChange, notify, embedded = false, credentials = [], onExpiryChange }: Props) {
  const [editing, setEditing] = useState<McpServerConfig | null>(null)
  const [testing, setTesting] = useState('')
  const save = async (server: McpServerConfig) => {
    try {
      onChange(await window.desktop.saveMcpServer(server))
      setEditing(null)
      notify('MCP 连接已安全保存，后续任务将自动复用')
    } catch (error) { notify(String(error), true) }
  }
  const test = async (server: McpServerConfig) => {
    setTesting(server.id)
    try {
      const result = await window.desktop.testMcpServer(server.id)
      onChange(servers.map((item) => item.id === server.id ? result : item))
      notify(`连接成功，发现 ${result.toolCount || 0} 个工具`)
    } catch (error) { notify(String(error), true) }
    finally { setTesting('') }
  }
  const remove = async (server: McpServerConfig) => {
    if (!window.confirm(`确定删除「${server.name}」吗？`)) return
    try { onChange(await window.desktop.deleteMcpServer(server.id)); notify('连接已删除') }
    catch (error) { notify(String(error), true) }
  }
  if (editing && embedded) return <ConnectionEditor server={editing} embedded credentials={credentials} onExpiryChange={onExpiryChange} onClose={() => setEditing(null)} onSave={save} />
  return <div className="connections-manager">
    <div className="connections-manager-toolbar"><div><strong>第三方服务</strong><span>配置一次，后续任务持续复用</span></div><button className="secondary-button small" onClick={() => setEditing(blank())}><Plus size={15} />添加 MCP 服务</button></div>
    {servers.length === 0 ? <div className="empty-state compact"><Plug size={28} /><h3>还没有扩展连接</h3><p>添加 MCP 服务，为 Agent 接入企业系统和第三方工具。</p><button className="secondary-button" onClick={() => setEditing(blank())}><Plus size={16} />配置连接</button></div> : <div className="connection-grid">{servers.map((server) => {
      const credential = credentials.find((item) => item.id === credentialId('mcp', server.id))
      return <article className="connection-card" key={server.id}>
        <header><div className="connection-icon">{server.transport === 'stdio' ? <TerminalSquare size={22} /> : <Globe2 size={22} />}</div><div><h3>{server.name}</h3><span>{server.transport === 'stdio' ? '本地 STDIO' : 'Streamable HTTP'}</span></div><Toggle checked={server.enabled} label={`${server.enabled ? '停用' : '启用'}${server.name}`} onChange={(enabled) => void save({ ...server, enabled })} /></header>
        <div className="connection-detail">{server.transport === 'stdio' ? <><span>启动命令</span><code>{server.command} {(server.args || []).join(' ')}</code></> : <><span>服务地址</span><code>{server.url}</code></>}</div>
        <div className={`connection-status ${credential?.status === 'expired' ? 'error' : server.status}`}>
          {credential?.status === 'expired' ? <CircleAlert size={15} /> : server.status === 'connected' ? <CheckCircle2 size={15} /> : server.status === 'error' ? <CircleAlert size={15} /> : <Server size={15} />}
          <span>{credential?.status === 'expired' ? '凭证已过期或鉴权失效，请编辑后重新配置' : server.status === 'connected' ? `已连接 · ${server.toolCount || 0} 个工具` : server.status === 'error' ? server.error || '连接异常' : credential?.status === 'valid' ? '配置已验证，将持续复用' : '配置已保存，尚未连接'}</span>
        </div>
        <footer><button className="text-button" disabled={testing === server.id} onClick={() => void test(server)}><PlugZap size={14} />{testing === server.id ? '测试中…' : '测试连接'}</button><div className="row-actions"><button className="icon-button" aria-label={`编辑${server.name}`} onClick={() => setEditing(server)}><Pencil size={15} /></button><button className="icon-button danger" aria-label={`删除${server.name}`} onClick={() => void remove(server)}><Trash2 size={15} /></button></div></footer>
      </article>
    })}</div>}
    {!embedded && editing && <ConnectionEditor server={editing} credentials={credentials} onExpiryChange={onExpiryChange} onClose={() => setEditing(null)} onSave={save} />}
  </div>
}

interface EditorProps {
  server: McpServerConfig
  embedded?: boolean
  credentials?: CredentialState[]
  onExpiryChange?: (reference: CredentialReference, expiresAt?: number) => Promise<void>
  onClose: () => void
  onSave: (server: McpServerConfig) => Promise<void>
}

function ConnectionEditor({ server, embedded = false, credentials = [], onExpiryChange, onClose, onSave }: EditorProps) {
  const [form, setForm] = useState(server)
  const [argsText, setArgsText] = useState((server.args || []).join('\n'))
  const [envText, setEnvText] = useState(Object.entries(server.env || {}).map(([key, value]) => `${key}=${value}`).join('\n'))
  const [saving, setSaving] = useState(false)
  const credential = credentials.find((item) => item.id === credentialId('mcp', server.id))
  const submit = async () => {
    const env = Object.fromEntries(envText.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
      const index = line.indexOf('=')
      return [index > 0 ? line.slice(0, index).trim() : line, index > 0 ? line.slice(index + 1) : '']
    }))
    setSaving(true)
    await onSave({ ...form, args: argsText.split('\n').map((line) => line.trim()).filter(Boolean), env })
    setSaving(false)
  }
  const fields = <>
    <div className="form-field"><label>服务名称</label><input autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="例如：企业知识库" /></div>
    <div className="form-field"><label>传输方式</label><div className="radio-cards"><button className={form.transport === 'stdio' ? 'selected' : ''} onClick={() => setForm({ ...form, transport: 'stdio' })}><TerminalSquare size={18} /><span><strong>本地 stdio</strong><small>启动本地服务进程</small></span></button><button className={form.transport === 'http' ? 'selected' : ''} onClick={() => setForm({ ...form, transport: 'http' })}><Globe2 size={18} /><span><strong>远程 HTTP</strong><small>连接 Streamable HTTP</small></span></button></div></div>
    {form.transport === 'stdio' ? <><div className="form-field"><label>启动命令</label><input value={form.command || ''} onChange={(event) => setForm({ ...form, command: event.target.value })} placeholder="npx" /></div><div className="form-field"><label>命令参数（每行一个）</label><textarea rows={4} value={argsText} onChange={(event) => setArgsText(event.target.value)} placeholder={'-y\n@modelcontextprotocol/server-filesystem\n/path/to/workspace'} /></div></> : <div className="form-field"><label>MCP 服务 URL</label><input value={form.url || ''} onChange={(event) => setForm({ ...form, url: event.target.value })} placeholder="https://example.com/mcp" /></div>}
    <div className="form-field"><label>环境变量 / 鉴权（每行 KEY=VALUE）</label><textarea rows={4} value={envText} onChange={(event) => setEnvText(event.target.value)} placeholder="API_KEY=你的凭证" /><small className="field-help">留空的已有值会保留；新值加密保存，不会回显。</small></div>
    {server.id && onExpiryChange && <CredentialFields state={credential} onExpiryChange={(expiresAt) => onExpiryChange({ kind: 'mcp', resourceId: server.id, name: form.name || server.name }, expiresAt)} />}
    <div className="modal-actions"><button className="secondary-button" onClick={onClose}><X size={16} />取消</button><button className="primary-button" disabled={saving || !form.name.trim()} onClick={() => void submit()}>{saving ? '保存中…' : '保存连接'}</button></div>
  </>
  if (embedded) return <div className="connection-editor-inline"><header><div><h3>{server.id ? '编辑 MCP 连接' : '添加 MCP 服务'}</h3><p>保存后将持续复用，鉴权失效时再提醒。</p></div></header>{fields}</div>
  return <Modal title={server.id ? '编辑 MCP 连接' : '添加 MCP 服务'} subtitle="配置保存后可持续使用，可先保存再测试。" onClose={onClose}>{fields}</Modal>
}
