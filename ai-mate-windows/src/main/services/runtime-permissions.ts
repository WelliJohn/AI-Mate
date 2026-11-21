import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { PermissionDecision, PermissionRequest, Session } from '../../shared/types'
import type { ModelToolCall } from '../agent/model'
import { insideRoot } from './security'
import { normalizeCommandArguments } from '../tools/local'

export type { PermissionDecision, PermissionRequest } from '../../shared/types'
export type PermissionPrompt = (request: PermissionRequest) => Promise<PermissionDecision>
export type PermissionOverrides = {
  roots: string[]
  allowHighRisk: boolean
  fullAccess: boolean
}

export class PermissionDeniedError extends Error {}

function operationKey(call: ModelToolCall): string {
  if (call.name === 'run_command') return `${call.name}:${String(call.arguments.command || '').trim() || 'unknown'}`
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
  const cwd = path.resolve(session.workspace, configuredCwd)
  return commandPathInputs(call).map((input) => resolveCommandPath(input, session.workspace, cwd))
    .filter((candidate) => !roots.some((root) => insideRoot(candidate, root)))
}

function needsOperationPermission(call: ModelToolCall, outsidePaths: string[]): boolean {
  if (call.name === 'web_fetch') return call.arguments.allow_local_urls === true
  if (call.name.startsWith('mcp__')) return !/(?:read|get|list|search|query|fetch|find|download)/i.test(call.name)
  return outsidePaths.length > 0
}

export class RuntimePermissionService {
  private sessionRoots = new Map<string, Set<string>>()
  private sessionOperations = new Map<string, Set<string>>()
  private promptQueue: Promise<void> = Promise.resolve()

  constructor(private prompt: PermissionPrompt = async () => 'deny') {}

  clearSession(sessionId: string): void {
    this.sessionRoots.delete(sessionId)
    this.sessionOperations.delete(sessionId)
  }

  private request(request: PermissionRequest): Promise<PermissionDecision> {
    const result = this.promptQueue.then(() => this.prompt(request))
    this.promptQueue = result.then(() => undefined, () => undefined)
    return result
  }

  async authorize(session: Session, call: ModelToolCall, roots: string[], _allowShell: boolean, attachmentOnly: boolean): Promise<PermissionOverrides> {
    if (session.permissionMode === 'full') return { roots: [path.parse(session.workspace).root], allowHighRisk: true, fullAccess: true }
    const rememberedRoots = [...(this.sessionRoots.get(session.id) || [])]
    const authorizedRoots = [...new Set([...roots, ...rememberedRoots])]
    const onceRoots: string[] = []
    for (const input of attachmentOnly ? [] : pathArguments(call)) {
      const candidate = path.resolve(session.workspace, input)
      if ([...authorizedRoots, ...onceRoots].some((root) => insideRoot(candidate, root))) continue
      const target = grantRoot(candidate)
      const decision = await this.request({
        kind: 'folder',
        target,
        operation: call.name,
        detail: `Agent 请求访问授权工作区之外的目录。原始目标：${candidate}。允许后仅按所选范围授权，拒绝或关闭弹窗不会执行此操作。`,
      })
      if (decision === 'deny') throw new PermissionDeniedError(`用户未授权访问目录 ${target}`)
      if (decision === 'session') {
        const grants = this.sessionRoots.get(session.id) || new Set<string>()
        grants.add(target)
        this.sessionRoots.set(session.id, grants)
        authorizedRoots.push(target)
      } else onceRoots.push(target)
    }
    const effectiveRoots = [...new Set([...authorizedRoots, ...onceRoots])]
    const outsidePaths = outsideCommandPaths(session, call, effectiveRoots)
    const commandTool = isCommandTool(call)
    let allowOutsideRoots = false
    if (needsOperationPermission(call, outsidePaths)) {
      const key = operationKey(call)
      const remembered = this.sessionOperations.get(session.id)?.has(key)
      if (!remembered) {
        const summary = operationSummary(call)
        const pathDetail = outsidePaths.length ? `检测到授权目录之外的路径：${outsidePaths.slice(0, 3).join('、')}。` : '该操作需要额外授权。'
        const decision = await this.request({
          kind: 'operation',
          target: call.name,
          operation: summary,
          detail: `${pathDetail}选择“会话内永久允许”后，本会话内同类操作不再询问，拒绝或关闭弹窗不会执行。`,
        })
        if (decision === 'deny') throw new PermissionDeniedError(`用户拒绝了高风险操作：${call.name}`)
        if (decision === 'session') {
          const grants = this.sessionOperations.get(session.id) || new Set<string>()
          grants.add(key)
          this.sessionOperations.set(session.id, grants)
        }
      }
      allowOutsideRoots = true
    }
    return {
      roots: allowOutsideRoots ? [path.parse(session.workspace).root] : effectiveRoots,
      allowHighRisk: commandTool || allowOutsideRoots,
      fullAccess: false,
    }
  }
}
