/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Store } from '../src/main/services/store'
import { ToolExecutor } from '../src/main/agent/executor'
import { McpManager } from '../src/main/services/mcp'
import type { ModelClient } from '../src/main/agent/model'
import { embeddedPythonPath, resolveEmbeddedPython, executeLocalTool, LOCAL_TOOLS, type LocalFileRecord } from '../src/main/tools/local'
import { EXECUTION_MODE_PROFILES, mergeSessionMetadata } from '../src/shared/data'

// 依赖 Seatbelt 沙箱、内嵌 Python 或 zsh/bash 的命令执行用例仅在 macOS 运行；
// Windows 走 PowerShell + 白名单约束，由 windows-platform.test.ts 单独覆盖。
const itMac = process.platform === 'darwin' ? it : it.skip
// 内嵌 Python（resources/python，未入库）只在带该运行时的开发/打包机存在；
// CI 全新检出无此目录，相关用例需进一步按实际可用性跳过，避免环境缺失导致失败。
const itEmbeddedPython = process.platform === 'darwin' && resolveEmbeddedPython() ? it : it.skip

let root = ''
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-store-')) })
afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('local persistence', () => {
  it('recovers stale running sessions after restart', () => {
    const store = new Store(root)
    const now = Date.now()
    store.createSession({ id: 'one', title: 'Task', mode: 'chat', workspace: store.defaultWorkspace, createdAt: now, updatedAt: now, messages: [], status: 'running' })
    const restarted = new Store(root)
    expect(restarted.getSession('one').status).toBe('cancelled')
    expect(restarted.getSession('one').mode).toBe('agent')
  })
  it('migrates legacy default tool limits while preserving customized values', () => {
    const store = new Store(root)
    expect(store.getSettings().maxSteps).toBe(150)
    store.saveSettings({ ...store.getSettings(), maxSteps: 12 })
    expect(new Store(root).getSettings().maxSteps).toBe(150)
    const previousDefault = new Store(root)
    previousDefault.saveSettings({ ...previousDefault.getSettings(), maxSteps: 40 })
    expect(new Store(root).getSettings().maxSteps).toBe(150)
    previousDefault.saveSettings({ ...previousDefault.getSettings(), maxSteps: 200 })
    expect(new Store(root).getSettings().maxSteps).toBe(200)
    previousDefault.saveSettings({ ...previousDefault.getSettings(), maxSteps: 500 })
    expect(new Store(root).getSettings().maxSteps).toBe(500)
    const customized = new Store(root)
    customized.saveSettings({ ...customized.getSettings(), maxSteps: 32 })
    expect(new Store(root).getSettings().maxSteps).toBe(32)
  })
  it('persists the configurable document font scale', () => {
    const store = new Store(root)
    expect(store.getSettings().documentFontScale).toBe(1.1)
    expect(store.getSettings().uiFontSize).toBe('standard')
    expect(store.getSettings().debugLogging).toBe(false)
    store.saveSettings({ ...store.getSettings(), documentFontScale: 1.25, uiFontSize: 'large', debugLogging: true })
    const reloaded = new Store(root).getSettings()
    expect(reloaded.documentFontScale).toBe(1.25)
    expect(reloaded.uiFontSize).toBe('large')
    expect(reloaded.debugLogging).toBe(true)
  })
  it('uses the configured default folder for new sessions while allowing per-session overrides', () => {
    const store = new Store(root)
    const preferred = path.join(root, 'preferred-workspace')
    const overridden = path.join(root, 'other-workspace')
    fs.mkdirSync(preferred)
    fs.mkdirSync(overridden)
    store.saveSettings({ ...store.getSettings(), defaultWorkspace: preferred, workspaceRoots: [preferred] })
    const first = store.createSessionForMode('agent')
    expect(first.workspace).toBe(preferred)
    store.updateSession(first.id, (session) => { session.workspace = overridden })
    const second = store.createSessionForMode('team')
    expect(store.getSession(first.id).workspace).toBe(overridden)
    expect(second.workspace).toBe(preferred)
    expect(store.getSettings().workspaceRoots).toContain(preferred)
  })
  it('persists execution modes and defaults existing sessions to fast mode', () => {
    fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify([{ id: 'legacy', title: 'Legacy', mode: 'agent', workspace: root, createdAt: 1, updatedAt: 1, messages: [], status: 'idle' }]))
    const store = new Store(root)
    expect(store.getSession('legacy').executionMode).toBe('fast')
    const session = store.createSessionForMode('agent')
    expect(session.executionMode).toBe('fast')
    store.updateSession(session.id, (current) => { current.executionMode = 'max' })
    store.flush()
    expect(new Store(root).getSession(session.id).executionMode).toBe('max')
    expect(EXECUTION_MODE_PROFILES.fast.stepLimit(40)).toBe(40)
    expect(EXECUTION_MODE_PROFILES.thinking.stepLimit(40)).toBe(40)
    expect(EXECUTION_MODE_PROFILES.max.stepLimit(40)).toBe(40)
    expect(EXECUTION_MODE_PROFILES.fast.stepLimit(100)).toBe(100)
    expect(EXECUTION_MODE_PROFILES.thinking.stepLimit(100)).toBe(100)
    expect(EXECUTION_MODE_PROFILES.max.stepLimit(100)).toBe(100)
  })
  it('applies workflow-scoped skill composition without changing global switches', async () => {
    const store = new Store(root)
    store.saveSkills(store.getSkills().map((skill) => ['office-suite', 'ppt-master'].includes(skill.id) ? { ...skill, enabled: false } : skill))
    const executor = new ToolExecutor(store, new McpManager(), () => ({}) as ModelClient, () => undefined)
    const session = store.createSession({ id: 'one', title: 'Task', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'idle' })
    expect((await executor.availableTools(session)).some((tool) => tool.name === 'create_document')).toBe(false)
    executor.setSkillOverride('run', ['office-suite'])
    expect((await executor.availableTools(session, undefined, 'run')).some((tool) => tool.name === 'create_document')).toBe(true)
    expect((await executor.availableTools(session, undefined, 'run')).map((tool) => tool.name)).toEqual(expect.arrayContaining(['edit_document', 'merge_pdf', 'extract_pdf_pages']))
    expect(store.getSkills().find((skill) => skill.id === 'office-suite')?.enabled).toBe(false)
    expect(store.getSkills().find((skill) => skill.id === 'office-suite')?.prompt).toContain('先根据用户原始问题明确其真实目的')
    expect(store.getSkills().find((skill) => skill.id === 'office-suite')?.prompt).toContain('删除不影响回答用户问题的内容')
  })
  it('preserves streamed messages and attachments when session metadata changes', () => {
    const store = new Store(root)
    const session = store.createSession({ id: 'one', title: 'Task', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    const withUpload = {
      ...session,
      messages: [{ id: 'user', sessionId: 'one', role: 'user' as const, content: '分析附件', attachments: [{ id: 'file', name: 'report.pdf', path: '/tmp/report.pdf', size: 10, extension: 'pdf', createdAt: 1 }], createdAt: 1, status: 'completed' as const }],
      activityLog: [{ id: 'activity', runId: 'run', label: '读取附件', kind: 'plan' as const, status: 'running' as const, createdAt: 1 }],
    }
    const switched = { ...withUpload, mode: 'team' as const, updatedAt: 2 }
    const streamed = { ...withUpload, messages: [...withUpload.messages, { id: 'assistant', sessionId: 'one', role: 'assistant' as const, content: '正在分析', createdAt: 2, status: 'streaming' as const }] }
    const merged = mergeSessionMetadata(streamed, switched)
    expect(merged.mode).toBe('team')
    expect(merged.messages).toHaveLength(2)
    expect(merged.messages[0]?.attachments?.[0]?.name).toBe('report.pdf')
    expect(merged.activityLog).toEqual(withUpload.activityLog)
  })
  it('loads redistributable official skills and persists custom organization', () => {
    const store = new Store(root)
    const official = store.getSkills().filter((skill) => skill.id.startsWith('anthropic-'))
    expect(official).toHaveLength(14)
    expect(new Set(official.map((skill) => skill.id)).size).toBe(14)
    expect(official.every((skill) => skill.license === 'Apache-2.0' && skill.resourcesPath && fs.existsSync(skill.resourcesPath))).toBe(true)
    expect(official.some((skill) => /(?:docx|pptx|xlsx|doc-coauthoring|anthropic-pdf)$/.test(skill.id))).toBe(false)
    expect(store.getSkills().find((skill) => skill.id === 'ppt-master')).toMatchObject({ version: '6.8.0', enabled: true, license: 'MIT', packageType: 'folder' })
    expect(fs.existsSync(path.join(store.getSkills().find((skill) => skill.id === 'ppt-master')!.resourcesPath!, 'workflows', 'routing.md'))).toBe(true)
    store.organizeSkills(['anthropic-skill-creator', 'file-workspace'], { customCategory: '团队效率', group: '文档生产' })
    const restarted = new Store(root)
    expect(restarted.getSkills().find((skill) => skill.id === 'anthropic-skill-creator')).toMatchObject({ customCategory: '团队效率', group: '文档生产' })
    expect(restarted.getSkills().find((skill) => skill.id === 'file-workspace')).toMatchObject({ customCategory: '团队效率', group: '文档生产' })
  })
  itMac('uses embedded Node and Python tools outside a minimal GUI PATH', async () => {
    vi.stubEnv('PATH', '/usr/bin:/bin')
    const context = { workspace: root, roots: [root], allowShell: true }
    await expect(executeLocalTool('run_command', { command: 'node', args: ['--version'] }, context)).resolves.toMatch(/v\d+\./)
    await expect(executeLocalTool('run_command', { command: 'npm', args: ['--version'] }, context)).resolves.toMatch(/\d+\./)
    await expect(executeLocalTool('run_command', { command: 'npx', args: ['--version'] }, context)).resolves.toMatch(/\d+\./)
    const embedded = resolveEmbeddedPython()
    // 开源包不内嵌 Python 时，仅在存在系统 python3 时验证回退；两者皆无则跳过 Python 断言。
    if (!embedded) {
      const shell = await executeLocalTool('shell_exec', { command: 'node -p "process.execPath"; npm --version; npx --version' }, context)
      expect(shell).toContain(process.execPath)
      return
    }
    const shell = await executeLocalTool('shell_exec', { command: 'node -p "process.execPath"; npm --version; npx --version; command -v python3; python3 -c "import sys; print(sys.executable)"' }, context)
    expect(shell).toContain(process.execPath)
    expect(shell).toContain(path.join(path.dirname(embeddedPythonPath()), 'python3'))
    const python = await executeLocalTool('run_command', { command: 'python3', args: ['-c', "import importlib.util as u; print('json OK' if u.find_spec('json') else 'json MISSING')"] }, context)
    expect(python).toContain('json OK')
  })
  itMac('runs Python without user site packages', async () => {
    const context = { workspace: root, roots: [root], allowShell: true }
    const embedded = resolveEmbeddedPython()
    if (!embedded) {
      // 无内嵌运行时：仅在系统 python3 可用时做基础可用性验证，否则跳过。
      const fallback = embeddedPythonPath()
      if (!fallback) return
      const result = await executeLocalTool('run_command', { command: 'python3', args: ['-c', "import sys; print('FALLBACK_OK', sys.version_info[:2])"] }, context)
      expect(result).toContain('FALLBACK_OK')
      return
    }
    const result = await executeLocalTool('run_command', { command: 'python3', args: ['-c', 'import sys,site; print(sys.prefix); print(sys.version_info[:2]); print(site.ENABLE_USER_SITE)'] }, context)
    const runtimeRoot = path.resolve(path.dirname(embeddedPythonPath()), '..')
    expect(result).toContain(runtimeRoot)
    expect(result).toContain('(3, 11)')
    expect(result).toContain('False')
    expect(embeddedPythonPath()).not.toContain('/Library/Frameworks/Python.framework')
  })
  itMac('loads bundled common Python libraries without on-demand installation', async () => {
    // 该用例仅适用于自带完整科学计算库的内嵌运行时；开源包回退系统 Python 时跳过。
    if (!resolveEmbeddedPython()) return
    const context = { workspace: root, roots: [root], allowShell: true }
    const result = await executeLocalTool('run_command', { command: 'python3', args: ['-c', "import requests,bs4,lxml,dateutil,yaml,PIL,numpy,pandas,openpyxl,matplotlib; print('COMMON_PYTHON_IMPORTS_OK',requests.__version__,numpy.__version__,pandas.__version__)"] }, context)
    expect(result).toContain('COMMON_PYTHON_IMPORTS_OK')
    expect(result).toContain('2.34.2')
    expect(result).toContain('2.4.6')
    expect(result).toContain('2.3.3')
  })
  itMac('supports sandbox workspaces containing Chinese characters and spaces', async () => {
    const workspace = path.join(root, '授权 工作区')
    fs.mkdirSync(workspace)
    const result = await executeLocalTool('run_command', { command: 'python3', args: ['-c', "open('中文文件.txt','w').write('路径正常'); print('中文路径执行成功')"] }, { workspace, roots: [workspace], allowShell: true })
    expect(result).toContain('中文路径执行成功')
    expect(fs.readFileSync(path.join(workspace, '中文文件.txt'), 'utf8')).toBe('路径正常')
  })
  itEmbeddedPython('uses embedded Python with resource limits through the compatibility runner', async () => {
    const context = { workspace: root, roots: [root], allowShell: true }
    const result = await executeLocalTool('run_command', { command: 'python3', args: ['-c', 'import sys; print("PYTHON_RUN_OK", sys.version_info[:2])'] }, context)
    expect(result).toContain('PYTHON_RUN_OK (3, 11)')
  })
  itEmbeddedPython('python_run executes embedded Python in the sandbox', async () => {
    const context = { workspace: root, roots: [root], allowShell: true }
    const result = await executeLocalTool('python_run', { code: 'import sys; print("PYTHON_RUN_OK", sys.version_info[:2])' }, context)
    expect(result).toContain('PYTHON_RUN_OK (3, 11)')
  })
  itMac('keeps command temporary directories inside the workspace and removes them afterwards', async () => {
    const context = { workspace: root, roots: [root], allowShell: false }
    const result = await executeLocalTool('python_run', { code: "import os,tempfile,pathlib; directory=tempfile.mkdtemp(); pathlib.Path(directory,'marker.txt').write_text('temporary'); print('COMMAND_TEMP='+directory); print('TMPDIR='+os.environ['TMPDIR'])" }, context)
    const directories = [...result.matchAll(/(?:^|\n)(?:COMMAND_TEMP|TMPDIR)=([^\n]+)/g)].map((match) => match[1].trim())
    const temporaryRoot = path.join(root, '.aimate', 'tmp')
    expect(directories).toHaveLength(2)
    for (const directory of directories) {
      expect(directory.startsWith(`${temporaryRoot}${path.sep}`)).toBe(true)
      expect(fs.existsSync(directory)).toBe(false)
    }
    expect(fs.readdirSync(temporaryRoot)).toEqual([])
  })
  itMac('allows only read-only git commands without a prompt boundary check', async () => {
    const context = { workspace: root, roots: [root], allowShell: true }
    await expect(executeLocalTool('run_command', { command: 'git', args: ['status', '--short'] }, context)).resolves.toBeTruthy()
    await expect(executeLocalTool('run_command', { command: 'git', args: ['log', '--oneline', '-1'] }, context)).resolves.toBeTruthy()
    for (const args of [['add', '.'], ['commit', '-m', 'x'], ['checkout', '-b', 'x'], ['config', 'user.name', 'x'], ['pull'], ['reset', '--hard']]) {
      await expect(executeLocalTool('run_command', { command: 'git', args }, { ...context, allowHighRisk: true })).rejects.toThrow('只读')
    }
  })

  itMac('shell_exec runs without user shell aliases and blocks dangerous commands', async () => {
    const context = { workspace: root, roots: [root], allowShell: true }
    const result = await executeLocalTool('shell_exec', { command: 'echo SHELL_EXEC_OK $HOME' }, context)
    expect(result).toContain('SHELL_EXEC_OK')
    await expect(executeLocalTool('shell_exec', { command: 'sudo true' }, context)).rejects.toThrow('不允许的高风险操作')
    await expect(executeLocalTool('shell_exec', { command: 'rm -rf /tmp/example' }, context)).rejects.toThrow('不允许的高风险操作')
  })
  itMac('reassembles oversized UTF-8 shell commands before executing them', async () => {
    const context = { workspace: root, roots: [root], allowShell: true }
    const payload = '甲🙂'.repeat(40000)
    const result = await executeLocalTool('shell_exec', { command: `printf '%s' '${payload}' > large-shell-output.txt` }, context)
    expect(result).toContain('超长命令已按 64KB 分块拼接')
    expect(fs.readFileSync(path.join(root, 'large-shell-output.txt'), 'utf8')).toBe(payload)
  })
  itMac('returns shell output beyond the previous 100KB transport limit', async () => {
    const context = { workspace: root, roots: [root], allowShell: true }
    const result = await executeLocalTool('shell_exec', { command: "printf 'x%.0s' {1..120000}; printf '\\nOUTPUT_END'" }, context)
    expect(result.length).toBeGreaterThan(120000)
    expect(result).toContain('OUTPUT_END')
  })
  itMac('collects Python and shell output files for chat delivery', async () => {
    const files: LocalFileRecord[] = []
    const context = { workspace: root, roots: [root], allowShell: true, onFile: (file: LocalFileRecord) => files.push(file) }
    await executeLocalTool('run_command', { command: 'python3', args: ['-c', "from pathlib import Path; Path('python-result.txt').write_text('python output', encoding='utf-8')"] }, context)
    await executeLocalTool('shell_exec', { command: "printf 'shell output' > shell-result.txt" }, context)
    expect(files.map((file) => path.basename(file.path))).toEqual(expect.arrayContaining(['python-result.txt', 'shell-result.txt']))
    expect(files.filter((file) => ['python-result.txt', 'shell-result.txt'].includes(path.basename(file.path)))).toMatchObject([{ created: true, purpose: 'result', automatic: true }, { created: true, purpose: 'result', automatic: true }])
  })
  itMac('finalizes generated files as chat attachments while cleaning intermediate scripts', async () => {
    const store = new Store(root)
    store.saveSettings({ ...store.getSettings(), allowShell: true })
    const session = store.createSession({ id: 'one', title: 'Files', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'write-script', name: 'write_file', arguments: { path: 'temporary.py', content: 'print("temp")', purpose: 'intermediate' } }] }
        if (calls === 2) return { content: '', toolCalls: [{ id: 'generate-output', name: 'shell_exec', arguments: { command: "printf '交付内容' > delivered.txt; printf 'print(\"changed\")' > temporary.py" } }] }
        return { content: '文件已生成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    await executor.run(session, 'run', [], LOCAL_TOOLS.filter((tool) => ['write_file', 'shell_exec'].includes(tool.name)), new AbortController().signal)
    const delivery = await executor.finalizeFiles('run', session.workspace)
    expect(delivery.files.map((file) => file.name)).toEqual(['delivered.txt'])
    expect(delivery.files[0]).toMatchObject({ path: path.join(session.workspace, 'delivered.txt'), extension: 'txt' })
    expect(delivery.removed).toBe(1)
    expect(fs.existsSync(path.join(session.workspace, 'temporary.py'))).toBe(false)
  })
  itMac('delivers only the HTML entry and user-facing companion files for web outputs', async () => {
    const store = new Store(root)
    store.saveSettings({ ...store.getSettings(), allowShell: true })
    const session = store.createSession({ id: 'one', title: 'Web', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'web-output', name: 'shell_exec', arguments: { command: "printf '<html><script src=\"app.js\"></script></html>' > index.html; printf 'console.log(\"app\")' > app.js; printf 'body{}' > styles.css; printf 'guide' > guide.html; printf '使用说明' > notes.txt" } }] }
        return { content: '网页已生成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    await executor.run(session, 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'shell_exec'), new AbortController().signal)
    const delivery = await executor.finalizeFiles('run', session.workspace)
    expect(delivery.files.map((file) => file.name)).toEqual(['index.html', 'notes.txt'])
    expect(fs.existsSync(path.join(session.workspace, 'app.js'))).toBe(true)
    expect(fs.existsSync(path.join(session.workspace, 'styles.css'))).toBe(true)
    expect(fs.existsSync(path.join(session.workspace, 'guide.html'))).toBe(true)
  })
  it('delivers generated Excel workbooks as openable result files', async () => {
    const store = new Store(root)
    const session = store.createSession({ id: 'one', title: 'Excel', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    let step = 0
    const model = {
      complete: async () => {
        step += 1
        if (step === 1) return { content: '', toolCalls: [{ id: 'create-excel', name: 'create_document', arguments: { title: '经营数据', filename: '经营数据.xlsx', format: 'xlsx', sections: [{ heading: '经营数据', rows: [{ 项目: '收入', 金额: 100 }] }] } }] }
        return { content: '表格已生成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    await executor.run(session, 'excel', [], LOCAL_TOOLS.filter((tool) => tool.name === 'create_document'), new AbortController().signal)
    const delivery = await executor.finalizeFiles('excel', session.workspace)
    expect(delivery.files.map((file) => file.name)).toEqual(['经营数据.xlsx'])
    expect(delivery.files[0]).toMatchObject({ extension: 'xlsx', path: path.join(session.workspace, '经营数据.xlsx') })
    expect(fs.existsSync(delivery.files[0].path)).toBe(true)
  })
  it('delivers only the approved universal result file formats', async () => {
    const store = new Store(root)
    const session = store.createSession({ id: 'one', title: 'Formats', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    const allowed = ['docx', 'pdf', 'md', 'txt', 'xlsx', 'csv', 'pptx', 'json', 'xml', 'cad', 'zip', 'html', 'png']
    const unsupported = ['js', 'yaml', 'htm']
    const names = [...allowed.map((extension) => `allowed.${extension}`), ...unsupported.map((extension) => `unsupported.${extension}`)]
    let step = 0
    const model = {
      complete: async () => {
        const name = names[step]
        step += 1
        if (name) return { content: '', toolCalls: [{ id: `write-${step}`, name: 'write_file', arguments: { path: name, content: 'result', purpose: 'result' } }] }
        return { content: '完成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    await executor.run(session, 'formats', [], LOCAL_TOOLS.filter((tool) => tool.name === 'write_file'), new AbortController().signal)
    const delivery = await executor.finalizeFiles('formats', session.workspace)
    expect(delivery.files.map((file) => file.name).sort()).toEqual(allowed.map((extension) => `allowed.${extension}`).sort())
    expect(delivery.files.every((file) => allowed.includes(file.extension))).toBe(true)
  })
  itMac('delivers only files newly created by the current task', async () => {
    const store = new Store(root)
    store.saveSettings({ ...store.getSettings(), allowShell: true })
    const session = store.createSession({ id: 'one', title: 'Fresh outputs', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    const existingReport = path.join(session.workspace, 'existing-report.md')
    const existingText = path.join(session.workspace, 'existing.txt')
    fs.writeFileSync(existingReport, '已有报告')
    fs.writeFileSync(existingText, '已有内容')
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'overwrite-existing', name: 'create_document', arguments: { title: '覆盖报告', filename: existingReport, format: 'md', sections: [{ heading: '更新', content: '本次修改了已有报告' }] } }] }
        if (calls === 2) return { content: '', toolCalls: [{ id: 'mixed-output', name: 'shell_exec', arguments: { command: "printf '修改已有内容' > existing.txt; printf '本任务新文件' > fresh.txt" } }] }
        return { content: '处理完成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    await executor.run(session, 'run', [], LOCAL_TOOLS.filter((tool) => ['create_document', 'shell_exec'].includes(tool.name)), new AbortController().signal)
    const delivery = await executor.finalizeFiles('run', session.workspace)
    expect(delivery.files.map((file) => file.name)).toEqual(['fresh.txt'])
    expect(fs.readFileSync(existingReport, 'utf8')).toContain('本次修改了已有报告')
    expect(fs.readFileSync(existingText, 'utf8')).toBe('修改已有内容')
  })
  itEmbeddedPython('sandboxed Python cannot read unauthorized system files', async () => {
    const context = { workspace: root, roots: [root], allowShell: true }
    const result = await executeLocalTool('run_command', { command: 'python3', args: ['-c', "try:\n open('/etc/passwd').read()\n print('SYSTEM_FILE_LEAK')\nexcept OSError:\n print('SYSTEM_FILE_READ_DENIED')"] }, context)
    expect(result).toContain('SYSTEM_FILE_READ_DENIED')
    expect(result).not.toContain('root:')
  })
  itEmbeddedPython('allows workspace writes and host networking but denies escape writes in the sandbox', async () => {
    const context = { workspace: root, roots: [root], allowShell: true }
    await executeLocalTool('run_command', { command: 'python3', args: ['-c', "open('sandbox-allowed.txt','w').write('sandbox')"] }, context)
    expect(fs.readFileSync(path.join(root, 'sandbox-allowed.txt'), 'utf8')).toBe('sandbox')
    const escaped = path.join(os.tmpdir(), `wbmax-escape-${process.pid}.tmp`)
    try {
      const denied = await executeLocalTool('run_command', { command: 'python3', args: ['-c', `open(${JSON.stringify(escaped)},'w').write('escape')`] }, context)
      expect(denied).toMatch(/Operation not permitted|Permission denied/)
      expect(denied).toContain('命令退出码：1')
    } finally {
      fs.rmSync(escaped, { force: true })
    }
    const server = http.createServer((_request, response) => response.end('SANDBOX_NETWORK_OK'))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const address = server.address()
      if (!address || typeof address !== 'object') throw new Error('测试服务器未启动')
      const result = await executeLocalTool('run_command', { command: 'python3', args: ['-c', `import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:${address.port}',timeout=5).read().decode())`] }, context)
      expect(result).toContain('SANDBOX_NETWORK_OK')
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
  itEmbeddedPython('installs and imports third-party Python packages from the managed dependency directory', async () => {
    const dependencyRoot = path.join(root, 'managed-deps')
    const context = { workspace: root, roots: [root], allowShell: true, dependencyRoot }
    const pipIndex = process.env.AIMATE_TEST_PIP_INDEX_URL || 'https://pypi.tuna.tsinghua.edu.cn/simple'
    await executeLocalTool('run_command', { command: 'python3', args: ['-m', 'pip', 'install', '--no-deps', '-i', pipIndex, 'six==1.16.0'] }, context)
    expect(fs.existsSync(path.join(dependencyRoot, 'python', 'six.py'))).toBe(true)
    const result = await executeLocalTool('run_command', { command: 'python3', args: ['-c', 'import six; print(six.__version__)'] }, context)
    expect(result).toContain('1.16.0')
  }, 60000)
  // 安装本地临时包（不联网），验证 npm 全局安装落在应用托管的 prefix 目录内，
  // CI 双平台都能确定性运行，不受网络与镜像可用性影响。
  it('installs local npm packages into the managed global prefix', async () => {
    const dependencyRoot = path.join(root, 'managed-deps')
    const context = { workspace: root, roots: [root], allowShell: true, dependencyRoot }
    const packageDir = path.join(root, 'local-pkg')
    fs.mkdirSync(packageDir, { recursive: true })
    fs.writeFileSync(path.join(packageDir, 'package.json'), JSON.stringify({ name: 'aimate-local-pkg', version: '1.0.0', main: 'index.js' }))
    fs.writeFileSync(path.join(packageDir, 'index.js'), 'module.exports = 1\n')
    await executeLocalTool('run_command', { command: 'npm', args: ['install', '--global', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline', packageDir] }, context)
    const prefix = path.join(dependencyRoot, 'npm')
    const installed = [path.join(prefix, 'lib', 'node_modules', 'aimate-local-pkg', 'package.json'), path.join(prefix, 'node_modules', 'aimate-local-pkg', 'package.json')]
      .some((candidate) => fs.existsSync(candidate))
    expect(installed).toBe(true)
  }, 60000)
  itMac('returns concise command errors with stderr and exit codes instead of the sandbox profile', async () => {
    const context = { workspace: root, roots: [root], allowShell: true }
    const result = await executeLocalTool('run_command', { command: 'python3', args: ['-c', "import sys; sys.stderr.write('具体脚本错误'); sys.exit(3)"] }, context)
    expect(result).toContain('具体脚本错误')
    expect(result).toContain('命令退出码：3')
    expect(result).not.toContain('(deny default)')
    expect(result).not.toContain('sandbox-exec -p')
  })
  itMac('accepts serialized run_command arguments without aborting the task', async () => {
    const store = new Store(root)
    store.saveSettings({ ...store.getSettings(), allowShell: true })
    const session = store.createSession({ id: 'one', title: 'Command', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'command-1', name: 'run_command', arguments: { command: 'node', args: '["--version"]' } }] }
        return { content: '命令执行完成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    const result = await executor.run(session, 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'run_command'), new AbortController().signal)
    expect(result).toBe('命令执行完成')
    expect(store.getSession('one').activityLog?.find((activity) => activity.label === 'run_command')).toMatchObject({ status: 'completed', detail: expect.stringContaining('$ node --version') })
  })
  it.each([
    ['fast', 200, 200],
    ['thinking', 10, 10],
    ['max', 4, 4],
  ] as const)('uses the %s execution budget and model options', async (mode, configuredSteps, expectedSteps) => {
    const store = new Store(root)
    store.saveSettings({ ...store.getSettings(), maxSteps: configuredSteps })
    const session = store.createSession({ id: 'one', title: 'Task', mode: 'agent', executionMode: mode, workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    let calls = 0
    const model = {
      complete: async (messages: Array<{ role: string; content: string | null }>, ...args: unknown[]) => {
        calls += 1
        expect(args[3]).toBe(EXECUTION_MODE_PROFILES[mode].timeoutMs)
        expect(args[5]).toBe(mode)
        const last = messages.at(-1)?.content
        if (typeof last === 'string' && last.startsWith('工具步骤已达到上限')) return { content: '已根据现有结果总结', toolCalls: [] }
        return { content: '', toolCalls: [{ id: `read-${calls}`, name: 'read_file', arguments: { path: `missing-${calls}.txt` } }] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    const result = await executor.run(session, 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'read_file'), new AbortController().signal)
    expect(result).toBe('已根据现有结果总结')
    expect(EXECUTION_MODE_PROFILES[mode].stepLimit(configuredSteps)).toBe(expectedSteps)
    expect(calls).toBe(expectedSteps + 1)
  })
  it('retains intermediate files at the step limit and cleans them after later completion', async () => {
    const store = new Store(root)
    store.saveSettings({ ...store.getSettings(), maxSteps: 1 })
    const session = store.createSession({ id: 'one', title: 'Limited', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'write-limited', name: 'write_file', arguments: { path: 'limited.tmp', content: '后续仍需使用', purpose: 'intermediate' } }] }
        return { content: '任务尚未完成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    await executor.run(session, 'limited', [], LOCAL_TOOLS.filter((tool) => tool.name === 'write_file'), new AbortController().signal)
    expect(executor.isRunIncomplete('limited')).toBe(true)
    const target = path.join(session.workspace, 'limited.tmp')
    const preserved = await executor.finalizeFiles('limited', session.workspace, 'one', true)
    expect(preserved.removed).toBe(0)
    expect(fs.existsSync(target)).toBe(true)
    const completed = await executor.finalizeFiles('next', session.workspace, 'one', false)
    expect(completed.removed).toBe(1)
    expect(fs.existsSync(target)).toBe(false)
  })
  it('rejects malformed write_file arguments without model-based correction', async () => {
    const store = new Store(root)
    const session = store.createSession({ id: 'one', title: 'Task', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    let calls = 0
    const model = {
      complete: async (messages: Array<{ role: string; content: string | null }>) => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'bad-call', name: 'write_file', arguments: {}, argumentError: '模型返回的工具参数不是有效 JSON', rawArguments: '{"path":"notes.md","content":"第一行\n第二行 "重点" C:\\work","purpose":"result"' }] }
        expect(messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'bad-call' })
        expect(messages.at(-1)?.content).toContain('不是有效 JSON')
        return { content: '已返回写入参数错误', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    const result = await executor.run(session, 'run', [{ role: 'user', content: '保存重点内容' }], LOCAL_TOOLS.filter((tool) => tool.name === 'write_file'), new AbortController().signal)
    expect(result).toBe('已返回写入参数错误')
    expect(calls).toBe(2)
    expect(fs.existsSync(path.join(store.defaultWorkspace, 'notes.md'))).toBe(false)
    expect(store.getSession('one').activityLog?.find((activity) => activity.label === 'write_file')?.status).toBe('failed')
  })
  it('rejects schema-invalid write_file fields without converting them', async () => {
    const store = new Store(root)
    const session = store.createSession({ id: 'one', title: 'Task', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'schema-call', name: 'write_file', arguments: { path: 'schema.txt', content: 12345, purpose: 'result' } }] }
        return { content: '字段类型不符合要求', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    const result = await executor.run(session, 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'write_file'), new AbortController().signal)
    expect(result).toBe('字段类型不符合要求')
    expect(calls).toBe(2)
    expect(fs.existsSync(path.join(store.defaultWorkspace, 'schema.txt'))).toBe(false)
    expect(store.getSession('one').activityLog?.find((activity) => activity.label === 'write_file')?.status).toBe('failed')
  })
  it('rejects malformed python_run arguments without model-based correction', async () => {
    const store = new Store(root)
    store.saveSettings({ ...store.getSettings(), allowShell: true })
    const session = store.createSession({ id: 'one', title: 'Task', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    let calls = 0
    const model = {
      complete: async (messages: Array<{ role: string; content: string | null }>) => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'bad-python', name: 'python_run', arguments: {}, argumentError: '模型返回的工具参数不是有效 JSON', rawArguments: '{"code":"print("PYTHON_REPAIR_OK")","network":true}' }] }
        expect(messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'bad-python' })
        expect(messages.at(-1)?.content).toContain('不是有效 JSON')
        return { content: 'Python 参数错误', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    const result = await executor.run(session, 'run', [{ role: 'user', content: '运行 Python 检查' }], LOCAL_TOOLS.filter((tool) => tool.name === 'python_run'), new AbortController().signal)
    expect(result).toBe('Python 参数错误')
    expect(calls).toBe(2)
    expect(store.getSession('one').activityLog?.find((activity) => activity.label === 'python_run')?.status).toBe('failed')
  })
  it('retries an empty final summary and reports the configured limit in the prompt', async () => {
    const store = new Store(root)
    store.saveSettings({ ...store.getSettings(), maxSteps: 2 })
    const session = store.createSession({ id: 'one', title: 'Task', mode: 'agent', executionMode: 'max', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    let calls = 0
    const model = {
      complete: async (messages: Array<{ role: string; content: string | null }>) => {
        calls += 1
        if (calls <= 2) return { content: '', toolCalls: [{ id: `read-${calls}`, name: 'read_file', arguments: { path: `missing-${calls}.txt` } }] }
        const last = messages.at(-1)?.content || ''
        expect(last).toContain('上限 2 次')
        if (calls === 3) return { content: '', toolCalls: [] }
        expect(last).toContain('上一次没有返回总结')
        return { content: '已根据工具结果补充总结', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    const result = await executor.run(session, 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'read_file'), new AbortController().signal)
    expect(result).toBe('已根据工具结果补充总结')
    expect(calls).toBe(4)
  })
  it('allows repeated writes and lets the model finish the task', async () => {
    const store = new Store(root)
    const session = store.createSession({ id: 'one', title: 'Task', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    let calls = 0
    const model = {
      complete: async (messages: Array<{ role: string; content: string | null }>) => {
        calls += 1
        if (calls <= 3) return { content: '', toolCalls: [{ id: `write-${calls}`, name: 'write_file', arguments: { path: 'notes.md', content: '已保存的内容' } }] }
        expect(messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'write-3' })
        expect(messages.at(-1)?.content).toContain('已写入')
        return { content: '文件已保存', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    const result = await executor.run(session, 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'write_file'), new AbortController().signal)
    expect(result).toBe('文件已保存')
    expect(calls).toBe(4)
    expect(fs.readFileSync(path.join(store.defaultWorkspace, 'notes.md'), 'utf8')).toBe('已保存的内容')
    const activities = store.getSession('one').activityLog?.filter((activity) => activity.label === 'write_file')
    expect(activities?.filter((activity) => activity.status === 'completed')).toHaveLength(3)
    expect(activities?.filter((activity) => activity.status === 'failed')).toHaveLength(0)
  })
  itMac('hides process scripts and data sources from results while a primary document exists', async () => {
    const store = new Store(root)
    store.saveSettings({ ...store.getSettings(), allowShell: true })
    const session = store.createSession({ id: 'one', title: 'Report', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'gen', name: 'shell_exec', arguments: { command: "printf 'doc' > 周报.docx; printf 'x' > build.py; printf 'a,b\\n1,2' > raw-data.csv; printf 'cfg' > settings.json; printf 'log' > run.log; printf 'final' > 结论.txt" } }] }
        return { content: '周报已生成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    await executor.run(session, 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'shell_exec'), new AbortController().signal)
    const delivery = await executor.finalizeFiles('run', session.workspace)
    expect(delivery.files.map((file) => file.name).sort()).toEqual(['周报.docx', '结论.txt'])
    expect(fs.existsSync(path.join(session.workspace, 'run.log'))).toBe(false)
    expect(fs.existsSync(path.join(session.workspace, 'build.py'))).toBe(false)
    expect(fs.existsSync(path.join(session.workspace, 'raw-data.csv'))).toBe(true)
    expect(fs.existsSync(path.join(session.workspace, 'settings.json'))).toBe(true)
  })
  itMac('delivers standalone data files while hiding unsupported scripts', async () => {
    const store = new Store(root)
    store.saveSettings({ ...store.getSettings(), allowShell: true })
    const session = store.createSession({ id: 'one', title: 'Script', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'gen', name: 'shell_exec', arguments: { command: "printf 'print(1)' > tool.py; printf 'x,y\\n1,2' > data.csv" } }] }
        return { content: '脚本与数据已生成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    await executor.run(session, 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'shell_exec'), new AbortController().signal)
    const delivery = await executor.finalizeFiles('run', session.workspace)
    expect(delivery.files.map((file) => file.name).sort()).toEqual(['data.csv'])
    expect(fs.existsSync(path.join(session.workspace, 'tool.py'))).toBe(true)
  })
  it('cleans intermediate files left behind after a failed run', async () => {
    const store = new Store(root)
    const session = store.createSession({ id: 'one', title: 'Fail', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    const tempFile = path.join(session.workspace, 'scratch.tmp')
    const scriptFile = path.join(session.workspace, 'helper.py')
    const resultFile = path.join(session.workspace, 'keep.md')
    fs.writeFileSync(tempFile, 'tmp')
    fs.writeFileSync(scriptFile, 'print(1)')
    fs.writeFileSync(resultFile, 'keep')
    const executor = new ToolExecutor(store, new McpManager(), () => ({}) as ModelClient, () => undefined)
    executor.setSkillOverride('run', undefined)
    const tracked: LocalFileRecord[] = [
      { path: tempFile, created: true, purpose: 'intermediate', automatic: true },
      { path: scriptFile, created: true, purpose: 'result', automatic: true },
      { path: resultFile, created: true, purpose: 'result' },
    ]
    tracked.forEach((file) => (executor as unknown as { trackFile: (runId: string, record: LocalFileRecord) => void }).trackFile('run', file))
    const cleanup = await executor.cleanupRunFiles('run', session.workspace)
    expect(cleanup.removed).toBe(2)
    expect(fs.existsSync(tempFile)).toBe(false)
    expect(fs.existsSync(scriptFile)).toBe(false)
    expect(fs.existsSync(resultFile)).toBe(true)
  })
  itMac('classifies temp-named files generated by shell as intermediate automatically', async () => {
    const files: LocalFileRecord[] = []
    const context = { workspace: root, roots: [root], allowShell: true, onFile: (file: LocalFileRecord) => files.push(file) }
    await executeLocalTool('shell_exec', { command: "printf 'a' > temp-cache.txt; printf 'b' > final.txt; printf 'c' > debug.log" }, context)
    const byName = Object.fromEntries(files.map((file) => [path.basename(file.path), file]))
    expect(byName['temp-cache.txt']?.purpose).toBe('intermediate')
    expect(byName['debug.log']?.purpose).toBe('intermediate')
    expect(byName['final.txt']?.purpose).toBe('result')
  })
  it('retries when the model returns an empty response instead of failing immediately', async () => {
    const store = new Store(root)
    const session = store.createSession({ id: 'one', title: 'Empty', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '   ', toolCalls: [] }
        return { content: '重试后得到有效答复', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    const result = await executor.run(session, 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'read_file'), new AbortController().signal)
    expect(result).toBe('重试后得到有效答复')
    expect(calls).toBe(2)
  })
  it('surfaces a friendly error after repeated empty responses', async () => {
    const store = new Store(root)
    const session = store.createSession({ id: 'one', title: 'Empty', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    const model = { complete: async () => ({ content: '', toolCalls: [] }) } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    await expect(executor.run(session, 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'read_file'), new AbortController().signal)).rejects.toThrow('模型多次返回空结果')
  })
  it('keeps explicitly declared result files even when their names look like process files', async () => {
    const store = new Store(root)
    const session = store.createSession({ id: 'one', title: 'Explicit', mode: 'agent', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    let calls = 0
    const model = {
      complete: async () => {
        calls += 1
        if (calls === 1) return { content: '', toolCalls: [{ id: 'write-log', name: 'write_file', arguments: { path: 'backup.md', content: '用户明确需要的日志分析', purpose: 'result' } }] }
        return { content: '日志分析已生成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    await executor.run(session, 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'write_file'), new AbortController().signal)
    const delivery = await executor.finalizeFiles('run', session.workspace)
    expect(delivery.files.map((file) => file.name)).toEqual(['backup.md'])
    expect(fs.existsSync(path.join(session.workspace, 'backup.md'))).toBe(true)
  })
  it('runs independent read-only tool calls in parallel while keeping write calls serial', async () => {
    const store = new Store(root)
    const session = store.createSession({ id: 'one', title: 'Parallel', mode: 'agent', executionMode: 'max', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    const active: string[] = []
    const maxActive = { value: 0 }
    let modelCalls = 0
    const model = {
      complete: async () => {
        modelCalls += 1
        if (modelCalls === 1) return {
          content: '',
          toolCalls: [
            { id: 'r1', name: 'read_file', arguments: { path: 'a.txt' } },
            { id: 'r2', name: 'read_file', arguments: { path: 'b.txt' } },
            { id: 'r3', name: 'list_files', arguments: { path: '.' } },
          ],
        }
        return { content: '并行读取完成', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    const originalExecute = executeLocalTool
    const spy = async (name: string, args: Record<string, unknown>) => {
      const label = `${name}:${String(args.path)}`
      active.push(label)
      maxActive.value = Math.max(maxActive.value, active.length)
      await new Promise((resolve) => setTimeout(resolve, 30))
      active.splice(active.indexOf(label), 1)
      return originalExecute(name, args, { workspace: session.workspace, roots: [session.workspace], allowShell: false })
    }
    const executeModule = await import('../src/main/tools/local')
    const stub = vi.spyOn(executeModule, 'executeLocalTool').mockImplementation(spy)
    try {
      const result = await executor.run(session, 'run', [], LOCAL_TOOLS.filter((tool) => ['read_file', 'list_files'].includes(tool.name)), new AbortController().signal)
      expect(result).toBe('并行读取完成')
    } finally {
      stub.mockRestore()
    }
    expect(maxActive.value).toBeGreaterThan(1)
  })
  it('defers session writes and flushes them on demand', () => {
    const store = new Store(root)
    const session = store.createSessionForMode('agent')
    const sessionsFile = path.join(store.root, 'sessions.json')
    const before = fs.statSync(sessionsFile).mtimeMs
    store.updateSession(session.id, (current) => { current.title = '防抖标题' })
    expect(store.getSession(session.id).title).toBe('防抖标题')
    const pending = JSON.parse(fs.readFileSync(sessionsFile, 'utf8')) as Array<{ title?: string }>
    expect(pending.some((item) => item.title === '防抖标题')).toBe(false)
    store.flush()
    const after = JSON.parse(fs.readFileSync(sessionsFile, 'utf8')) as Array<{ title?: string }>
    expect(after.some((item) => item.title === '防抖标题')).toBe(true)
    expect(fs.statSync(sessionsFile).mtimeMs).toBeGreaterThanOrEqual(before)
  })
  it('verifies completeness once before finishing a retrieval-heavy task', async () => {
    const store = new Store(root)
    const session = store.createSession({ id: 'one', title: 'Completeness', mode: 'agent', executionMode: 'max', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    let calls = 0
    const model = {
      complete: async (messages: Array<{ role: string; content: string | null }>) => {
        calls += 1
        const last = messages.at(-1)?.content || ''
        if (calls === 1) return { content: '', toolCalls: [{ id: 'r1', name: 'read_file', arguments: { path: 'a.txt' } }, { id: 'r2', name: 'read_file', arguments: { path: 'b.txt' } }] }
        if (last.includes('核对是否已获取')) return { content: '核对后确认信息完整的最终答案', toolCalls: [] }
        return { content: '尚未核对的初步答案', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    const result = await executor.run(session, 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'read_file'), new AbortController().signal)
    expect(result).toBe('核对后确认信息完整的最终答案')
    expect(calls).toBe(3)
    expect(store.getSession('one').activityLog?.some((activity) => activity.label === '正在核对信息完整性')).toBe(true)
  })
  it('continues retrieving when the completeness check asks for more information', async () => {
    const store = new Store(root)
    const session = store.createSession({ id: 'one', title: 'Continue', mode: 'agent', executionMode: 'max', workspace: store.defaultWorkspace, createdAt: 1, updatedAt: 1, messages: [], status: 'running' })
    let calls = 0
    const model = {
      complete: async (messages: Array<{ role: string; content: string | null }>) => {
        calls += 1
        const last = messages.at(-1)?.content || ''
        if (calls === 1) return { content: '', toolCalls: [{ id: 'r1', name: 'read_file', arguments: { path: 'a.txt' } }, { id: 'r2', name: 'read_file', arguments: { path: 'b.txt' } }] }
        if (last.includes('核对是否已获取')) return { content: '', toolCalls: [{ id: 'r3', name: 'read_file', arguments: { path: 'c.txt' } }] }
        return { content: '补充检索后的完整答案', toolCalls: [] }
      },
    } as unknown as ModelClient
    const executor = new ToolExecutor(store, new McpManager(), () => model, () => undefined)
    const result = await executor.run(session, 'run', [], LOCAL_TOOLS.filter((tool) => tool.name === 'read_file'), new AbortController().signal)
    expect(result).toBe('补充检索后的完整答案')
    expect(calls).toBe(4)
  })
})
