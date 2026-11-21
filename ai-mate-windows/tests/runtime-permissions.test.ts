import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { commandPathInputs, RuntimePermissionService, PermissionDeniedError, type PermissionRequest } from '../src/main/services/runtime-permissions'
import { PermissionDialogManager } from '../src/main/services/permission-dialog'
import type { BrowserWindow } from 'electron'
import { Store } from '../src/main/services/store'
import { ToolExecutor } from '../src/main/agent/executor'
import { AgentOrchestrator } from '../src/main/agent/orchestrator'
import { McpManager } from '../src/main/services/mcp'
import { LOCAL_TOOLS } from '../src/main/tools/local'
import type { ModelClient, ModelToolCall } from '../src/main/agent/model'
import type { RunEvent, Session } from '../src/shared/types'

let root = ''
let store: Store

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-permissions-'))
  store = new Store(root)
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

function session(permissionMode: Session['permissionMode'] = 'ask'): Session {
  return store.createSession({ id: 'session', title: '权限测试', mode: 'agent', permissionMode, workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
}

function call(name: string, args: Record<string, unknown>): ModelToolCall {
  return { id: 'call', name, arguments: args }
}

describe('runtime permissions', () => {
  it('runs low-risk tools inside authorized roots without prompting', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'deny' })
    const result = await service.authorize(session(), call('read_file', { path: 'notes.txt' }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(0)
    expect(result).toMatchObject({ allowHighRisk: false, fullAccess: false })
  })

  it('grants an outside folder only once when selected', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'once' })
    const current = session()
    const outside = path.join(root, 'outside', 'notes.txt')
    fs.mkdirSync(path.dirname(outside), { recursive: true })
    fs.writeFileSync(outside, '授权读取')
    const first = await service.authorize(current, call('read_file', { path: outside }), [store.defaultWorkspace], false, false)
    expect(first.roots).toContain(path.join(root, 'outside'))
    await service.authorize(current, call('read_file', { path: outside }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(2)
  })

  it('remembers session folder grants until the session is cleared', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'session' })
    const current = session()
    const outside = path.join(root, 'outside', 'notes.txt')
    fs.mkdirSync(path.dirname(outside), { recursive: true })
    fs.writeFileSync(outside, '授权读取')
    await service.authorize(current, call('read_file', { path: outside }), [store.defaultWorkspace], false, false)
    const second = await service.authorize(current, call('read_file', { path: outside }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(1)
    expect(second.roots).toContain(path.join(root, 'outside'))
    service.clearSession(current.id)
    await service.authorize(current, call('read_file', { path: outside }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(2)
  })

  it('denies access when the user rejects or closes the prompt', async () => {
    const service = new RuntimePermissionService(async () => 'deny')
    await expect(service.authorize(session(), call('read_file', { path: path.join(root, 'outside.txt') }), [store.defaultWorkspace], false, false)).rejects.toBeInstanceOf(PermissionDeniedError)
  })

  it('allows commands within authorized roots and remembers outside-path grants for the session', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'session' })
    const current = session()
    const nodeResult = await service.authorize(current, call('run_command', { command: 'node', args: ['--version'] }), [store.defaultWorkspace], true, false)
    expect(nodeResult.allowHighRisk).toBe(true)
    const insideResult = await service.authorize(current, call('shell_exec', { command: `rm -rf ${path.join(store.defaultWorkspace, 'inside.txt')}` }), [store.defaultWorkspace], false, false)
    expect(insideResult.allowHighRisk).toBe(true)
    expect(insideResult.roots).not.toEqual([path.parse(root).root])
    expect(requests).toHaveLength(0)
    const risky = call('shell_exec', { command: 'rm -rf /tmp/ai-mate-example' })
    const approved = await service.authorize(current, risky, [store.defaultWorkspace], true, false)
    expect(approved).toMatchObject({ allowHighRisk: true, fullAccess: false })
    await service.authorize(current, risky, [store.defaultWorkspace], true, false)
    await service.authorize(current, call('shell_exec', { command: 'rm -rf /tmp/ai-mate-another-example', cwd: store.defaultWorkspace }), [store.defaultWorkspace], true, false)
    expect(requests).toHaveLength(1)
    await service.authorize(current, call('run_command', { command: 'node', args: ['--version'] }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(1)
  })

  it('remembers run_command families for outside paths and clears grants with the session', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'session' })
    const current = session()
    await service.authorize(current, call('run_command', { command: 'git', args: ['reset', '--hard', path.join(root, 'outside-one')] }), [store.defaultWorkspace], true, false)
    await service.authorize(current, call('run_command', { command: 'git', args: ['clean', '-fd', path.join(root, 'outside-two')] }), [store.defaultWorkspace], true, false)
    expect(requests).toHaveLength(1)
    await service.authorize(current, call('run_command', { command: 'npm', args: ['uninstall', 'example', path.join(root, 'outside-three')] }), [store.defaultWorkspace], true, false)
    expect(requests).toHaveLength(2)
    service.clearSession(current.id)
    await service.authorize(current, call('run_command', { command: 'git', args: ['reset', '--hard', path.join(root, 'outside-four')] }), [store.defaultWorkspace], true, false)
    expect(requests).toHaveLength(3)
  })

  it('allows public Python web requests and browser User-Agent strings without prompting', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'deny' })
    const current = session()
    const code = `import urllib.request, re, ssl

def get(url, hdr=None):
    headers = {'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1'}
    if hdr:
        headers.update(hdr)
    request = urllib.request.Request(url, headers=headers)
    context = ssl.create_default_context()
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE
    return urllib.request.urlopen(request, timeout=20, context=context).read().decode('utf-8', 'ignore')

for url in ['https://www.zhaopin.com/jobdetail/CC149250010J41021339602.htm', 'https://m.zhaopin.com/jobs/CC149250010J41021339602.htm']:
    try:
        text = get(url)
        print(url, len(text))
        print(re.findall(r'salary[^,]{0,80}', text)[:10])
    except Exception as error:
        print(url, 'ERR', error)`
    await service.authorize(current, call('python_run', { code }), [store.defaultWorkspace], false, false)
    await service.authorize(current, call('shell_exec', { command: `python3 - <<'PY'\n${code}\nPY` }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(0)
  })

  it('recognizes Windows external paths without mistaking URLs or browser versions for files', () => {
    const command = String.raw`$ua = 'Mozilla/5.0 AppleWebKit/605.1.15 Safari/604.1'; Invoke-WebRequest 'https://example.com/report'; [IO.File]::ReadAllText('C:\outside\file.txt'); [IO.File]::ReadAllText('C:\Users\Me\AI Mate\工作区\file.txt'); [IO.File]::ReadAllText('\\server\share\file.txt'); Get-Content ..\outside.txt; Get-Content ~\Desktop\outside.txt; Get-Content $env:USERPROFILE\Desktop\other.txt`
    const inputs = commandPathInputs(call('shell_exec', { command }))
    expect(inputs).toEqual(expect.arrayContaining([
      String.raw`C:\outside\file.txt`,
      String.raw`C:\Users\Me\AI Mate\工作区\file.txt`,
      String.raw`\\server\share\file.txt`,
      String.raw`..\outside.txt`,
      String.raw`~\Desktop\outside.txt`,
      String.raw`$env:USERPROFILE\Desktop\other.txt`,
    ]))
    expect(inputs).not.toContain('/5.0')
    expect(inputs).not.toContain('/605.1.15')
    expect(inputs).not.toContain('/604.1')
    expect(inputs.some((input) => input.includes('example.com'))).toBe(false)
  })

  it('checks shell and Python content for external paths without mistaking URLs or workspace paths', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'once' })
    const current = session()
    const inside = path.join(store.defaultWorkspace, 'inside.txt')
    const insideWithSpaces = path.join(store.defaultWorkspace, 'nested folder', 'inside file.txt')
    await service.authorize(current, call('shell_exec', { command: 'curl https://example.com/report' }), [store.defaultWorkspace], false, false)
    await service.authorize(current, call('shell_exec', { command: "printf '<html><script src=\"app.js\"></script></html>' > index.html" }), [store.defaultWorkspace], false, false)
    await service.authorize(current, call('shell_exec', { command: `printf ok > ${inside}` }), [store.defaultWorkspace], false, false)
    await service.authorize(current, call('python_run', { code: `open(${JSON.stringify(inside)}, 'w').write('ok')` }), [store.defaultWorkspace], false, false)
    await service.authorize(current, call('python_run', { code: `open(${JSON.stringify(insideWithSpaces)}, 'w').write('ok')` }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(0)
    await service.authorize(current, call('shell_exec', { command: 'printf outside > ../outside.txt' }), [store.defaultWorkspace], false, false)
    await service.authorize(current, call('shell_exec', { command: 'printf outside > ~/outside.txt' }), [store.defaultWorkspace], false, false)
    await service.authorize(current, call('python_run', { code: "open('/etc/passwd').read()" }), [store.defaultWorkspace], false, false)
    await service.authorize(current, call('shell_exec', { command: "python3 -c \"open('/etc/passwd').read()\"" }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(4)
    expect(requests.every((request) => request.kind === 'operation')).toBe(true)
  })

  it('requires authorization for local URLs but not public web fetches', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'once' })
    const current = session()
    await service.authorize(current, call('web_fetch', { url: 'https://example.com/report' }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(0)
    await service.authorize(current, call('web_fetch', { url: 'http://127.0.0.1/report', allow_local_urls: true }), [store.defaultWorkspace], false, false)
    expect(requests).toHaveLength(1)
  })

  it('bypasses prompts in full access mode and resets when the session ends or restarts', async () => {
    const requests: PermissionRequest[] = []
    const service = new RuntimePermissionService(async (request) => { requests.push(request); return 'deny' })
    const current = session('full')
    const result = await service.authorize(current, call('shell_exec', { command: 'rm -rf /tmp/ai-mate-example', cwd: root }), [store.defaultWorkspace], false, false)
    expect(result).toMatchObject({ roots: [path.parse(root).root], allowHighRisk: true, fullAccess: true })
    expect(requests).toHaveLength(0)
    const events: RunEvent[] = []
    const model = { complete: async () => ({ content: '完成', toolCalls: [] }) } as unknown as ModelClient
    const orchestrator = new AgentOrchestrator(store, new McpManager(), () => model, (event) => events.push(event))
    orchestrator.closeSession(current.id)
    expect(store.getSession(current.id).permissionMode).toBe('ask')
    store.updateSession(current.id, (session) => { session.permissionMode = 'full' })
    expect(new Store(root).getSession(current.id).permissionMode).toBe('ask')
  })

  it('returns a permission denial to the model without executing the rejected operation', async () => {
    const target = path.join(root, 'denied.txt')
    let calls = 0
    let toolResult = ''
    const model = {
      complete: async (messages: Array<{ role: string; content?: unknown }>) => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [call('write_file', { path: target, content: '不应写入', purpose: 'result' })] }
        toolResult = String(messages.at(-1)?.content || '')
        return { content: '已告知用户权限被拒绝', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined, async () => 'deny')
    const result = await executor.run(session(), 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'write_file'), new AbortController().signal)
    expect(result).toBe('已告知用户权限被拒绝')
    expect(toolResult).toContain('权限拒绝')
    expect(fs.existsSync(target)).toBe(false)
  })

  it('executes out-of-scope operations without prompting in full access mode', async () => {
    const target = path.join(root, 'full-access.txt')
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [call('write_file', { path: target, content: '已授权', purpose: 'result' })] }
        return { content: '已完成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined, async () => { throw new Error('完全访问模式不应弹窗') })
    const result = await executor.run(session('full'), 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'write_file'), new AbortController().signal)
    expect(result).toBe('已完成')
    expect(fs.readFileSync(target, 'utf8')).toBe('已授权')
  })

  it('waits for the Markdown permission dialog response and denies all on close', async () => {
    let payload: { id: string; operation: string } | undefined
    const win = { isDestroyed: () => false, webContents: { send: (_channel: string, request: { id: string; operation: string }) => { payload = request } } } as unknown as BrowserWindow
    const manager = new PermissionDialogManager(() => win)
    const request = { kind: 'operation' as const, target: 'shell_exec', operation: '## Markdown 授权', detail: '核对操作' }
    const pending = manager.prompt(request)
    expect(payload?.operation).toContain('Markdown')
    manager.respond(payload!.id, 'once')
    await expect(pending).resolves.toBe('once')
    const closing = manager.prompt(request)
    manager.closeAll()
    await expect(closing).resolves.toBe('deny')
  })
})
