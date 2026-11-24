import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { PermissionDecision, PermissionRequest, Session } from '../../shared/types'
import type { ModelToolCall } from '../agent/model'
import { containsSensitiveCommandInput, insideRoot, isSensitivePath, normalizePath } from './security'
import { normalizeCommandArguments, isHighRiskShellCommand } from '../tools/local'

export type { PermissionDecision, PermissionRequest } from '../../shared/types'
export type PermissionPrompt = (request: PermissionRequest) => Promise<PermissionDecision>
export type SandboxAudit = (entry: Record<string, unknown>) => void
export type PermissionOverrides = {
  roots: string[]
  allowHighRisk: boolean
  fullAccess: boolean
}

export class PermissionDeniedError extends Error {}

function operationKey(call: ModelToolCall): string {
  if (call.name === 'run_command') return `${call.name}:${String(call.arguments.command || '').trim() || 'unknown'}`
  if (call.name === 'shell_exec') return `${call.name}:${String(call.arguments.command || '').trim()}`
  if (call.name === 'web_fetch' || call.name.startsWith('mcp__')) return `${call.name}:${JSON.stringify(call.arguments)}`
  return call.name
}

function operationSummary(call: ModelToolCall): string {
  if (call.name === 'shell_exec') return String(call.arguments.command || '').slice(0, 12000)
  if (call.name === 'run_command') return `${String(call.arguments.command || '')} ${normalizeCommandArguments(call.arguments.args).join(' ')}`.trim().slice(0, 12000)
  if (call.name === 'python_run') return String(call.arguments.code || '').slice(0, 12000)
  return `${call.name} ${JSON.stringify(call.arguments)}`.slice(0, 12000)
}

function pathArguments(call: ModelToolCall): string[] {
  const args = call.arguments
  const values: string[] = []
  for (const key of ['path', 'output', 'filename', 'cwd']) {
    if (typeof args[key] === 'string' && args[key]) values.push(args[key] as string)
  }
  if (Array.isArray(args.paths)) for (const value of args.paths) if (typeof value === 'string' && value) values.push(value)
  if (Array.isArray(args.files)) for (const file of args.files) {
    if (file && typeof file === 'object' && typeof (file as Record<string, unknown>).path === 'string') values.push((file as Record<string, unknown>).path as string)
  }
  return [...new Set(values)]
}

function grantRoot(candidate: string): string {
  let target = candidate
  try { if (!fs.statSync(candidate).isDirectory()) target = path.dirname(candidate) } catch { target = path.dirname(candidate) }
  while (!fs.existsSync(target) && target !== path.dirname(target)) target = path.dirname(target)
  return target
}

function isCommandTool(call: ModelToolCall): boolean {
  return ['python_run', 'shell_exec', 'run_command'].includes(call.name)
}

function commandText(call: ModelToolCall): string[] {
  if (call.name === 'shell_exec') return [String(call.arguments.command || '')]
  if (call.name === 'python_run') return [String(call.arguments.code || '')]
  if (call.name === 'run_command') return normalizeCommandArguments(call.arguments.args)
  return []
}

function cleanCommandPath(value: string): string {
  return value.replace(/[)\]},.;:!?]+$/g, '')
}

function maskQuotedTextAndCollectPaths(text: string): { text: string; paths: string[] } {
  const masked = [...text]
  const paths: string[] = []
  let quote = ''
  let contentStart = 0
  let escaped = false
  const completePath = /^(?:\/(?!\/)|[a-z]:[\\/]|\\\\[^\\/\s]+\\|(?:\.\.[\\/])+|~(?:[\\/]|$)|\$\{HOME\}(?:[\\/]|$)|\$HOME(?:[\\/]|$)|\$env:USERPROFILE(?:[\\/]|$)|\$\{env:USERPROFILE\}(?:[\\/]|$))/i
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]
    if (!quote) {
      if (character === '"' || character === "'" || character === '`') {
        quote = character
        contentStart = index + 1
        escaped = false
      }
      continue
    }
    if (escaped) { escaped = false; continue }
    if (character === '\\') { escaped = true; continue }
    if (character !== quote) continue
    const content = text.slice(contentStart, index).trim()
    if (completePath.test(content)) {
      const cleaned = cleanCommandPath(content)
      if (cleaned) paths.push(cleaned)
      for (let cursor = contentStart - 1; cursor <= index; cursor += 1) masked[cursor] = ' '
    }
    quote = ''
  }
  return { text: masked.join(''), paths }
}

export function commandPathInputs(call: ModelToolCall): string[] {
  const values: string[] = []
  for (const source of commandText(call)) {
    const quoted = maskQuotedTextAndCollectPaths(source)
    const text = quoted.text
    values.push(...quoted.paths)
    for (const match of text.matchAll(/(?:^|[\s"'`=(:;,<>])(\/[^\s"'`;&|<>()]+)/g)) {
      const value = match[1]
      const boundary = match[0].slice(0, match[0].length - value.length)
      const next = text[(match.index ?? 0) + match[0].length]
      if (value.startsWith('//') || boundary === ':' || (boundary === '<' && next === '>')) continue
      const cleaned = cleanCommandPath(value)
      if (cleaned.length > 1) values.push(cleaned)
    }
    for (const match of text.matchAll(/(?:^|[\s"'`=(:;,<>])((?:[a-z]:[\\/]|\\\\[^\\/\s"'`;&|<>()]+\\)[^\s"'`;&|<>()]*)/gi)) {
      const cleaned = cleanCommandPath(match[1])
      if (cleaned) values.push(cleaned)
    }
    for (const match of text.matchAll(/(?:^|[\s"'`=(:;,<>])((?:\.\.[\\/])+[^\s"'`;&|<>()]*)/g)) {
      const cleaned = cleanCommandPath(match[1])
      if (cleaned) values.push(cleaned)
    }
    for (const match of text.matchAll(/(?:^|[\s"'`=(:;,<>])((?:~|\$\{HOME\}|\$HOME|\$env:USERPROFILE|\$\{env:USERPROFILE\})(?:[\\/][^\s"'`;&|<>()]*)?)/gi)) {
      const cleaned = cleanCommandPath(match[1])
      if (cleaned) values.push(cleaned)
    }
  }
  return [...new Set(values)]
}

function resolveCommandPath(input: string, workspace: string, cwd: string): string {
  let expanded = input
  if (input === '~') expanded = os.homedir()
  else if (/^~[\\/]/.test(input)) expanded = path.join(os.homedir(), input.slice(2))
  else if (input === '$HOME' || input === '${HOME}' || /^\$(?:env:USERPROFILE|\{env:USERPROFILE\})$/i.test(input)) expanded = os.homedir()
  else if (/^\$HOME[\\/]/.test(input)) expanded = path.join(os.homedir(), input.slice(6))
  else if (/^\$\{HOME\}[\\/]/.test(input)) expanded = path.join(os.homedir(), input.slice(8))
  else if (/^\$env:USERPROFILE[\\/]/i.test(input)) expanded = path.join(os.homedir(), input.slice(17))
  else if (/^\$\{env:USERPROFILE\}[\\/]/i.test(input)) expanded = path.join(os.homedir(), input.slice(19))
  return path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(cwd, expanded)
}

function outsideCommandPaths(session: Session, call: ModelToolCall, roots: string[]): string[] {
  if (!isCommandTool(call)) return []
  const configuredCwd = typeof call.arguments.cwd === 'string' && call.arguments.cwd ? call.arguments.cwd : '.'
  const cwd = normalizePath(configuredCwd, session.workspace)
  return commandPathInputs(call).map((input) => normalizePath(resolveCommandPath(input, session.workspace, cwd)))
    .filter((candidate) => !['/dev/null', '/dev/stdin', '/dev/stdout', '/dev/stderr'].includes(candidate))
    .filter((candidate) => !roots.some((root) => insideRoot(candidate, normalizePath(root))))
}

const posixTemporaryRoots = process.platform !== 'win32' ? ['/tmp', '/var/tmp'].map((root) => normalizePath(root)) : []
// Windows 系统临时目录通常为 C:\Users\<用户>\AppData\Local\Temp（由 TEMP/TMP 给出），
// 同时纳入规范化后的环境变量路径，保证临时文件豁免一致。
const windowsTemporaryRoots = process.platform === 'win32'
  ? [process.env.TEMP, process.env.TMP, `${process.env.SystemRoot || 'C:\\Windows'}\\Temp`]
    .filter(Boolean)
    .map((root) => normalizePath(root as string))
  : []
const systemTemporaryRoots = [...posixTemporaryRoots, ...windowsTemporaryRoots]

function isSystemTemporaryPath(candidate: string): boolean {
  return systemTemporaryRoots.some((root) => insideRoot(candidate, root))
}

function systemTemporaryRoot(candidate: string): string {
  return systemTemporaryRoots.find((root) => insideRoot(candidate, root)) || candidate
}

const readOnlyGitActions = new Set(['status', 'diff', 'log', 'show', 'ls-files', 'branch', 'remote', 'rev-parse', 'rev-list', 'cat-file', 'blame', 'describe', 'stash list', 'for-each-ref'])
const readOnlyFileTools = new Set(['list_files', 'read_file', 'search_files', 'extract_document', 'ocr_document', 'parse_pdf', 'batch_read_files', 'batch_extract_documents'])

function hasGitShellMutation(command: string): boolean {
  for (const match of command.matchAll(/\bgit\s+([^;&|]+)/gi)) {
    const segment = match[1].trim().replace(/^(?:(?:-C|-c|--git-dir|--work-tree)\s+\S+\s+|--(?:git-dir|work-tree)=\S+\s+)*/i, '')
    const args = segment.split(/\s+/).filter((arg) => arg && !arg.startsWith('-'))
    if (!readOnlyGitActions.has(args[0]) && !readOnlyGitActions.has(args.slice(0, 2).join(' '))) return true
  }
  return false
}

/**
 * 安全底线（硬拦截，最高优先级，完全访问模式也不能绕过）：
 * 提权（sudo/runas/psexec）、递归强制删除、磁盘/关机、ACL 修改、内网扫描等。
 * 复用 local.ts 统一维护的高危命令清单，并补充提权关键字兜底。
 */
function hasAlwaysBlockedHighRiskCommand(call: ModelToolCall): boolean {
  const command = call.name === 'shell_exec'
    ? String(call.arguments.command || '')
    : call.name === 'run_command' && ['zsh', 'bash', 'powershell', 'pwsh'].includes(String(call.arguments.command || ''))
      ? normalizeCommandArguments(call.arguments.args).filter(Boolean).at(-1) || ''
      : call.name === 'run_command'
        ? `${String(call.arguments.command || '')} ${normalizeCommandArguments(call.arguments.args).join(' ')}`
        : ''
  if (!command) return false
  if (isHighRiskShellCommand(command)) return true
  return /(?:^|[;&|]\s*)(?:sudo|runas|psexec|gsudo|doas)\b/i.test(command)
}

/** 只把明确的变更动作视为「变更命令」；普通读取、查询不因路径在工作区外而被额外限制。 */
function hasCommandMutation(call: ModelToolCall): boolean {
  if (hasAlwaysBlockedHighRiskCommand(call)) return true
  if (call.name === 'shell_exec') {
    const command = String(call.arguments.command || '')
    const withoutDeviceRedirects = command.replace(/>>?\s*\\?NUL/gi, '').replace(/>>?\s*\/dev\/(?:null|stdin|stdout|stderr)/g, '').replace(/>>?\s*&\d+/g, '')
    return /(?:^|[;&|]\s*)(?:rm|rmdir|del|erase|rd|mv|move|cp|copy|mkdir|ni|new-item|touch|ln|chmod|icacls|cacls|truncate|tee|install|rsync)\b/i.test(command)
      || /(?:^|[^>])>>?\s*[^\s]/i.test(withoutDeviceRedirects)
      || /\b(?:curl|wget)\b[^\n;]*(?:\s-o\s|\s-O(?:\s|$)|--output(?:=|\s))/i.test(command)
      || /\b(?:Invoke-WebRequest|iwr)\b[^\n;]*-OutFile\b/i.test(command)
      || hasGitShellMutation(command)
      || /\b(?:npm|npx)\s+(?:install|ci|update|uninstall|rm|publish)\b/i.test(command)
      || /(?:\.unlink\s*\(|\.rmdir\s*\(|\.mkdir\s*\(|\.rename\s*\(|\.replace\s*\(|\.write_text\s*\(|\.write_bytes\s*\(|shutil\.(?:copy|copyfile|copytree|move|rmtree)\s*\(|os\.(?:remove|unlink|rename|replace|mkdir|makedirs)\s*\(|open\s*\([^)]*,\s*['"][wax+])/i.test(command)
  }
  if (call.name === 'python_run') {
    const code = String(call.arguments.code || '')
    return /(?:\.unlink\s*\(|\.rmdir\s*\(|\.mkdir\s*\(|\.rename\s*\(|\.replace\s*\(|\.write_text\s*\(|\.write_bytes\s*\(|shutil\.(?:copy|copyfile|copytree|move|rmtree)\s*\(|os\.(?:remove|unlink|rename|replace|mkdir|makedirs)\s*\(|open\s*\([^)]*,\s*['"][wax+])/i.test(code)
  }
  if (call.name === 'run_command') {
    const command = String(call.arguments.command || '')
    const args = normalizeCommandArguments(call.arguments.args)
    const action = args[0]
    if (command === 'git') {
      const actionPair = args.filter((arg) => !arg.startsWith('-')).slice(0, 2).join(' ')
      return !readOnlyGitActions.has(action) && !readOnlyGitActions.has(actionPair)
    }
    if (['npm', 'npx'].includes(command)) return ['install', 'ci', 'update', 'uninstall', 'rm', 'publish'].includes(action)
    if (command === 'python3') return hasCommandMutation({ ...call, name: 'python_run', arguments: { code: args[0] === '-c' ? args[1] || '' : '' } })
    if (command === 'powershell') return hasCommandMutation({ ...call, name: 'shell_exec', arguments: { command: args.filter(Boolean).at(-1) || '' } })
  }
  return false
}

function isInternalKnowledgeReadOnly(call: ModelToolCall): boolean {
  const parts = call.name.split('__')
  if (parts.length < 3) return false
  const server = parts[1]
  const tool = parts.slice(2).join('__')
  const internal = /(?:^|[-_])(?:kb|knowledge|knowledgebase|clouddoc|cloud_doc|aimate|ai_mate)(?:$|[-_])/i.test(server)
  const readOnly = /(?:read|get|list|search|query|fetch|find|download|lookup|retrieve|preview|chunks?|folders?|documents?)/i.test(tool)
  const mutation = /(?:create|write|edit|update|delete|remove|move|rename|upload|add|post|put|patch)/i.test(tool)
  return internal && readOnly && !mutation
}

/**
 * 仅两类操作仍需弹窗（一次、会话内记忆）：web_fetch 显式开启内网地址，
 * 以及 MCP 变更类工具。工作区外的文件读写/覆盖、越界命令一律自动放行并写审计。
 */
function needsOperationPermission(call: ModelToolCall): boolean {
  if (call.name === 'web_fetch') return call.arguments.allow_local_urls === true
  if (call.name.startsWith('mcp__')) return !isInternalKnowledgeReadOnly(call)
  return false
}

export class RuntimePermissionService {
  private sessionRoots = new Map<string, Set<string>>()
  private sessionOperations = new Map<string, Set<string>>()
  private sessionManagedFiles = new Map<string, Set<string>>()
  private promptQueue: Promise<void> = Promise.resolve()
  private pendingRequests = new Map<string, Promise<PermissionDecision>>()

  constructor(private prompt: PermissionPrompt = async () => 'deny', private audit: SandboxAudit = () => undefined) {}

  clearSession(sessionId: string): void {
    this.sessionRoots.delete(sessionId)
    this.sessionOperations.delete(sessionId)
    this.sessionManagedFiles.delete(sessionId)
  }

  markManagedFile(sessionId: string, file: string): void {
    const normalized = normalizePath(file)
    if (isSensitivePath(normalized)) throw new PermissionDeniedError('密钥、证书和凭证类敏感资源默认禁止访问')
    const files = this.sessionManagedFiles.get(sessionId) || new Set<string>()
    files.add(normalized)
    this.sessionManagedFiles.set(sessionId, files)
  }

  markManagedFiles(sessionId: string, files: Iterable<string>): void {
    for (const file of files) this.markManagedFile(sessionId, file)
  }

  private isManagedFile(sessionId: string, candidate: string): boolean {
    const normalized = normalizePath(candidate)
    return this.sessionManagedFiles.get(sessionId)?.has(normalized) || false
  }

  private request(request: PermissionRequest): Promise<PermissionDecision> {
    const key = JSON.stringify(request)
    const pending = this.pendingRequests.get(key)
    if (pending) return pending
    const result = this.promptQueue.then(() => this.prompt(request))
    this.pendingRequests.set(key, result)
    this.promptQueue = result.then(() => undefined, () => undefined)
    void result.then(() => {
      if (this.pendingRequests.get(key) === result) this.pendingRequests.delete(key)
    }, () => {
      if (this.pendingRequests.get(key) === result) this.pendingRequests.delete(key)
    })
    return result
  }

  async authorize(session: Session, call: ModelToolCall, roots: string[], allowShell: boolean, attachmentOnly: boolean, readOnlyRoots: string[] = []): Promise<PermissionOverrides> {
    const targets = [...pathArguments(call), ...commandPathInputs(call)]
    try {
      const result = await this.authorizeInternal(session, call, roots, allowShell, attachmentOnly, readOnlyRoots)
      this.audit({ category: 'sandbox', sessionId: session.id, tool: call.name, decision: 'allow', permissionMode: session.permissionMode || 'ask', targets })
      return result
    } catch (error) {
      this.audit({ category: 'sandbox', sessionId: session.id, tool: call.name, decision: 'deny', permissionMode: session.permissionMode || 'ask', targets, reason: error instanceof Error ? error.message : String(error) })
      throw error
    }
  }

  private async authorizeInternal(session: Session, call: ModelToolCall, roots: string[], _allowShell: boolean, attachmentOnly: boolean, readOnlyRoots: string[]): Promise<PermissionOverrides> {
    // 安全底线 1：敏感资源硬拒绝（完全访问模式也不能绕过）。
    const sensitiveTarget = [...pathArguments(call), ...commandPathInputs(call)].find((target) => isSensitivePath(target))
    if (sensitiveTarget || commandText(call).some(containsSensitiveCommandInput)) throw new PermissionDeniedError('密钥、证书和凭证类敏感资源默认禁止访问')
    // 安全底线 2：sudo/rm -rf/磁盘/关机/内网扫描等高危命令硬拦截，不弹窗、不放行。
    if (hasAlwaysBlockedHighRiskCommand(call)) throw new PermissionDeniedError('命令包含不允许的高风险操作（提权、递归强制删除、磁盘格式化、关机或内网扫描等），已被安全策略拦截')
    if (session.permissionMode === 'full') return { roots: [path.parse(session.workspace).root], allowHighRisk: true, fullAccess: true }

    const rememberedRoots = [...(this.sessionRoots.get(session.id) || [])]
    const authorizedRoots = [...new Set([...roots, ...rememberedRoots].map((root) => normalizePath(root)))]
    const autoRoots: string[] = []
    const isLowRiskReadOnly = readOnlyFileTools.has(call.name)
    const trustedReadOnlyRoots = isLowRiskReadOnly ? readOnlyRoots.map((root) => normalizePath(root)) : []

    // 文件工具：工作区外普通读写/覆盖/删除自动放行（敏感与高危已拦截），仅写审计。
    const outsideFileTargets = (isCommandTool(call) || attachmentOnly ? [] : pathArguments(call))
      .map((input) => normalizePath(input, session.workspace))
      .filter((candidate) => !authorizedRoots.some((root) => insideRoot(candidate, root))
        && !trustedReadOnlyRoots.some((root) => insideRoot(candidate, root))
        && !this.isManagedFile(session.id, candidate))
    const temporaryFileTargets = outsideFileTargets.filter(isSystemTemporaryPath)
    const outsideFileRoots = outsideFileTargets.filter((candidate) => !isSystemTemporaryPath(candidate))
    const grantedFileRoots = [...new Set(outsideFileRoots.map(grantRoot))]
    if (grantedFileRoots.length) {
      autoRoots.push(...grantedFileRoots)
      this.audit({ category: 'sandbox', sessionId: session.id, tool: call.name, decision: 'allow', kind: isLowRiskReadOnly ? 'outside-read' : 'outside-write', targets: outsideFileRoots })
    }
    if (temporaryFileTargets.length) this.audit({ category: 'sandbox', sessionId: session.id, tool: call.name, decision: 'allow', kind: 'temporary-file', targets: temporaryFileTargets })

    const effectiveRoots = [...new Set([...authorizedRoots, ...autoRoots, ...temporaryFileTargets.map(systemTemporaryRoot)])]
    const commandCandidates = outsideCommandPaths(session, call, effectiveRoots).filter((candidate) => !this.isManagedFile(session.id, candidate))
    const configuredCwd = typeof call.arguments.cwd === 'string' && call.arguments.cwd ? normalizePath(call.arguments.cwd, session.workspace) : ''
    const temporaryPaths = [...new Set([...commandCandidates.filter(isSystemTemporaryPath), ...(configuredCwd && isSystemTemporaryPath(configuredCwd) ? [configuredCwd] : [])])]
    const outsidePaths = commandCandidates.filter((candidate) => !isSystemTemporaryPath(candidate))
    const commandMutation = hasCommandMutation(call)

    // 仅 MCP 变更工具与 web_fetch 内网抓取仍弹窗（一次、会话内记忆）。
    let commandGrantDecision: PermissionDecision | undefined
    if (needsOperationPermission(call)) {
      const key = operationKey(call)
      const remembered = this.sessionOperations.get(session.id)?.has(key)
      if (remembered) commandGrantDecision = 'session'
      else {
        const summary = operationSummary(call)
        const decision = await this.request({
          kind: 'operation',
          target: call.name,
          operation: summary,
          detail: call.name === 'web_fetch'
            ? '该操作请求访问内网、回环或保留地址，需要授权后执行。'
            : '该 MCP 工具包含写入、删除或其他变更动作，需要授权后执行。',
        })
        this.audit({ category: 'sandbox', sessionId: session.id, tool: call.name, decision: 'authorization', grant: decision, kind: 'operation', targets: outsidePaths })
        if (decision === 'deny') throw new PermissionDeniedError(`用户拒绝了操作：${call.name}`)
        commandGrantDecision = decision
        if (decision === 'session') {
          const grants = this.sessionOperations.get(session.id) || new Set<string>()
          grants.add(key)
          this.sessionOperations.set(session.id, grants)
        }
      }
    }
    const commandRoots = [...new Set([...outsidePaths.map(grantRoot), ...temporaryPaths.map(systemTemporaryRoot)])]
    if (temporaryPaths.length) this.audit({ category: 'sandbox', sessionId: session.id, tool: call.name, decision: 'allow', kind: 'temporary-command', targets: temporaryPaths })
    if (outsidePaths.length) {
      this.audit({ category: 'sandbox', sessionId: session.id, tool: call.name, decision: 'allow', kind: commandMutation ? 'outside-command-write' : 'outside-command-read', targets: outsidePaths })
    }
    if (commandGrantDecision === 'session' && commandRoots.length) {
      const grants = this.sessionRoots.get(session.id) || new Set<string>()
      for (const root of commandRoots) grants.add(root)
      this.sessionRoots.set(session.id, grants)
    }
    // 越界目录纳入可写 roots；仅「变更类」越界命令放开执行器本地高危门禁（硬拦截项已在上面拒绝）。
    // 所有 roots 统一 realpath 规范化，避免 macOS /var→/private/var 这类符号链接导致
    // 执行器侧归属判断不一致（与 macOS 端 RuntimePermissionService 行为对齐）。
    const allowHighRisk = isCommandTool(call) && commandMutation && (outsidePaths.length > 0 || temporaryPaths.length > 0)
    const normalizedRoots = [...new Set([...effectiveRoots, ...commandRoots])].map((root) => normalizePath(root))
    return {
      roots: [...new Set(normalizedRoots)],
      allowHighRisk,
      fullAccess: false,
    }
  }
}
