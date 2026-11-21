/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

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
  /** 仅本次低风险命令可读取、不可写入的沙箱目录 */
  sandboxReadOnlyRoots: string[]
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
  try { if (fs.statSync(candidate).isDirectory()) return candidate } catch { /* 新文件或新目录仍按其直接父目录授权。 */ }
  const parent = path.dirname(candidate)
  return parent === path.parse(candidate).root && candidate !== parent ? candidate : parent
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

function commandPathInputs(call: ModelToolCall): string[] {
  const values: string[] = []
  for (const text of commandText(call)) {
    for (const match of text.matchAll(/(?:^|[\s"'`=(:;,<>])(\/[^\s"'`;&|<>()]+)/g)) {
      const value = match[1]
      const boundary = match[0].slice(0, match[0].length - value.length)
      const next = text[(match.index ?? 0) + match[0].length]
      if (value.startsWith('//') || boundary === ':' || (boundary === '<' && next === '>')) continue
      const cleaned = cleanCommandPath(value)
      if (cleaned.length > 1) values.push(cleaned)
    }
    // Windows 盘符绝对路径：C:\... 或 C:/...（含反斜杠与正斜杠两种写法）。
    for (const match of text.matchAll(/(?:^|[\s"'`=(:;,<>])([A-Za-z]:[\\/][^\s"'`;&|<>()]+)/g)) {
      const cleaned = cleanCommandPath(match[1])
      if (cleaned.length > 2) values.push(cleaned)
    }
    for (const match of text.matchAll(/(?:^|[\s"'`=(:;,<>])((?:\.\.\/)+[^\s"'`;&|<>()]*)/g)) {
      const cleaned = cleanCommandPath(match[1])
      if (cleaned) values.push(cleaned)
    }
    for (const match of text.matchAll(/(?:^|[\s"'`=(:;,<>])((?:~|\$\{HOME\}|\$HOME)(?:\/[^\s"'`;&|<>()]*)?)/g)) {
      const cleaned = cleanCommandPath(match[1])
      if (cleaned) values.push(cleaned)
    }
  }
  return [...new Set(values)]
}

function resolveCommandPath(input: string, workspace: string, cwd: string): string {
  let expanded = input
  // Windows 反斜杠路径统一交给 path 处理；~ 展开在各平台都基于 os.homedir()。
  if (input === '~') expanded = os.homedir()
  else if (input.startsWith('~/') || input.startsWith('~\\')) expanded = path.join(os.homedir(), input.slice(2))
  else if (input === '$HOME' || input === '${HOME}') expanded = os.homedir()
  else if (input.startsWith('$HOME/') || input.startsWith('$HOME\\')) expanded = path.join(os.homedir(), input.slice(6))
  else if (input.startsWith('${HOME}/') || input.startsWith('${HOME}\\')) expanded = path.join(os.homedir(), input.slice(8))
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

const posixTemporaryRoots = ['/tmp', '/var/tmp'].map((root) => normalizePath(root))
// Windows 的系统临时目录通常为 C:\Users\<用户>\AppData\Local\Temp（由 TEMP/TMP 给出），
// 同时纳入规范化后的环境变量路径，保证跨平台临时文件豁免一致。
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

/** 临时目录仅豁免文件操作；提权、磁盘、关机、扫描等系统高危动作仍然禁止。 */
function hasAlwaysBlockedHighRiskCommand(call: ModelToolCall): boolean {
  const command = call.name === 'shell_exec'
    ? String(call.arguments.command || '')
    : call.name === 'run_command' && ['zsh', 'bash'].includes(String(call.arguments.command || ''))
      ? normalizeCommandArguments(call.arguments.args).filter(Boolean).at(-1) || ''
      : ''
  return /(?:^|[;&|]\s*)(?:sudo|su|doas)\b/i.test(command)
    || /\b(?:dd|mkfs|diskutil|hdiutil|shutdown|reboot|halt|poweroff)\b/i.test(command)
    || /\b(?:nmap|masscan|zmap|arp-scan|nuclei|nikto)\b/i.test(command)
    || /\bnc\s+-[a-z]*[zl]/i.test(command)
    || /(?:^|[;&|]\s*)(?:launchctl|chmod\s+[0-7]{4}000|chown)\b/i.test(command)
}

function isHighRiskCommand(call: ModelToolCall): boolean {
  if (call.name === 'shell_exec') return isHighRiskShellCommand(String(call.arguments.command || ''))
  if (call.name !== 'run_command') return false
  const command = String(call.arguments.command || '')
  const args = normalizeCommandArguments(call.arguments.args)
  // POSIX 的 zsh/bash 与 Windows 的 PowerShell 都取末段脚本文本做高风险检测。
  if (['zsh', 'bash', 'powershell', 'pwsh'].includes(command)) return isHighRiskShellCommand(args.filter(Boolean).at(-1) || '')
  const action = args[0]
  return (command === 'git' && ['reset', 'clean', 'push', 'gc', 'reflog'].includes(action))
    || (['npm', 'npx'].includes(command) && ['rm', 'uninstall'].includes(action))
}

const readOnlyGitActions = new Set(['status', 'diff', 'log', 'show', 'ls-files', 'branch', 'remote', 'rev-parse', 'rev-list', 'cat-file', 'blame', 'describe', 'stash list', 'for-each-ref'])

function hasGitShellMutation(command: string): boolean {
  for (const match of command.matchAll(/\bgit\s+([^;&|]+)/gi)) {
    const segment = match[1].trim().replace(/^(?:(?:-C|-c|--git-dir|--work-tree)\s+\S+\s+|--(?:git-dir|work-tree)=\S+\s+)*/i, '')
    const args = segment.split(/\s+/).filter((arg) => arg && !arg.startsWith('-'))
    if (!readOnlyGitActions.has(args[0]) && !readOnlyGitActions.has(args.slice(0, 2).join(' '))) return true
  }
  return false
}

/** 只把明确的变更动作视为需要授权；普通读取、查询和解析命令不因路径在工作区外而弹窗。 */
function hasCommandMutation(call: ModelToolCall): boolean {
  if (isHighRiskCommand(call)) return true
  if (call.name === 'shell_exec') {
    const command = String(call.arguments.command || '')
    const withoutDeviceRedirects = command.replace(/>>?\s*\/dev\/(?:null|stdin|stdout|stderr)/g, '').replace(/>>?\s*&\d+/g, '')
    return /(?:^|[;&|]\s*)(?:rm|rmdir|mv|cp|mkdir|touch|ln|chmod|chown|truncate|tee|install|rsync)\b/i.test(command)
      || /(?:^|[^>])>>?\s*[^\s]/i.test(withoutDeviceRedirects)
      || /\b(?:sed|perl)\s+[^\n;]*\s-i(?:\s|$)/i.test(command)
      || /\b(?:curl|wget)\b[^\n;]*(?:\s-o\s|\s-O(?:\s|$)|--output(?:=|\s))/i.test(command)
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
  }
  return false
}

const readOnlyFileTools = new Set(['list_files', 'read_file', 'search_files', 'extract_document', 'ocr_document', 'parse_pdf', 'batch_read_files', 'batch_extract_documents'])

function isInternalKnowledgeReadOnly(call: ModelToolCall): boolean {
  const parts = call.name.split('__')
  if (parts.length < 3) return false
  const server = parts[1]
  const tool = parts.slice(2).join('__')
  const internal = /(?:^|[-_])(?:kb|knowledge|knowledgebase|clouddoc|cloud_doc|aimate|ai_mate)(?:$|[-_])/i.test(server)
  const readOnly = /(?:read|get|list|search|query|fetch|find|download|lookup|retrieve|preview|chunks?|folders?|documents?)/i.test(tool)
  const mutation = /(?:create|write|edit|update|delete|remove|move|rename|upload|add|post|put|patch|delete)/i.test(tool)
  return internal && readOnly && !mutation
}

function needsOperationPermission(call: ModelToolCall, outsidePaths: string[], commandNeedsReview = false): boolean {
  if (call.name === 'web_fetch') return call.arguments.allow_local_urls === true
  if (call.name.startsWith('mcp__')) return !isInternalKnowledgeReadOnly(call)
  if (isCommandTool(call)) return outsidePaths.length > 0 && commandNeedsReview
  return outsidePaths.length > 0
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

  private async authorizeInternal(session: Session, call: ModelToolCall, roots: string[], _allowShell: boolean, _attachmentOnly: boolean, readOnlyRoots: string[]): Promise<PermissionOverrides> {
    // WorkBuddy-style deny rules have the highest priority, including full mode.
    const sensitiveTarget = [...pathArguments(call), ...commandPathInputs(call)].find((target) => isSensitivePath(target))
    if (sensitiveTarget || commandText(call).some(containsSensitiveCommandInput)) throw new PermissionDeniedError('密钥、证书和凭证类敏感资源默认禁止访问')
    if (session.permissionMode === 'full') return { roots: [path.parse(session.workspace).root], sandboxReadOnlyRoots: [], allowHighRisk: true, fullAccess: true }
    const rememberedRoots = [...(this.sessionRoots.get(session.id) || [])]
    const authorizedRoots = [...new Set([...roots, ...rememberedRoots].map((root) => normalizePath(root)))]
    const onceRoots: string[] = []
    const isLowRiskReadOnly = readOnlyFileTools.has(call.name)
    const trustedReadOnlyRoots = isLowRiskReadOnly ? readOnlyRoots.map((root) => normalizePath(root)) : []
    const outsideFileTargets = isCommandTool(call) ? [] : pathArguments(call)
      .map((input) => normalizePath(input, session.workspace))
      .filter((candidate) => ![...authorizedRoots, ...onceRoots].some((root) => insideRoot(candidate, root))
        && !trustedReadOnlyRoots.some((root) => insideRoot(candidate, root))
        && !this.isManagedFile(session.id, candidate))
    const temporaryFileTargets = outsideFileTargets.filter(isSystemTemporaryPath)
    const outsideTargets = outsideFileTargets.filter((candidate) => !isSystemTemporaryPath(candidate))
    const requestedRoots = [...new Set(outsideTargets.map(grantRoot))]
    if (requestedRoots.length) {
      if (isLowRiskReadOnly) {
        onceRoots.push(...requestedRoots)
        this.audit({ category: 'sandbox', sessionId: session.id, tool: call.name, decision: 'allow', kind: 'low-risk-read', targets: outsideTargets })
      } else {
        const target = requestedRoots.join('、')
        const decision = await this.request({
          kind: 'folder',
          target,
          operation: call.name,
          detail: `Agent 请求在当前工作区之外执行变更或命令操作，涉及 ${outsideTargets.length} 个路径：${outsideTargets.slice(0, 5).join('、')}。本次仅弹窗一次；允许后仅授权所列目录，拒绝或关闭弹窗不会执行此操作。`,
        })
        this.audit({ category: 'sandbox', sessionId: session.id, tool: call.name, decision: 'authorization', grant: decision, kind: 'folder', targets: outsideTargets })
        if (decision === 'deny') throw new PermissionDeniedError(`用户未授权访问目录 ${target}`)
        if (decision === 'session') {
          const grants = this.sessionRoots.get(session.id) || new Set<string>()
          for (const root of requestedRoots) grants.add(root)
          this.sessionRoots.set(session.id, grants)
          authorizedRoots.push(...requestedRoots)
        } else onceRoots.push(...requestedRoots)
      }
    }
    const effectiveRoots = [...new Set([...authorizedRoots, ...onceRoots, ...temporaryFileTargets.map(systemTemporaryRoot)])]
    if (temporaryFileTargets.length) this.audit({ category: 'sandbox', sessionId: session.id, tool: call.name, decision: 'allow', kind: 'temporary-file', targets: temporaryFileTargets })
    const commandCandidates = outsideCommandPaths(session, call, effectiveRoots).filter((candidate) => !this.isManagedFile(session.id, candidate))
    const configuredCwd = typeof call.arguments.cwd === 'string' && call.arguments.cwd ? normalizePath(call.arguments.cwd, session.workspace) : ''
    const temporaryPaths = [...new Set([...commandCandidates.filter(isSystemTemporaryPath), ...(configuredCwd && isSystemTemporaryPath(configuredCwd) ? [configuredCwd] : [])])]
    const outsidePaths = commandCandidates.filter((candidate) => !isSystemTemporaryPath(candidate))
    const commandNeedsReview = hasCommandMutation(call)
    let commandGrantDecision: PermissionDecision | undefined
    const lowRiskCommand = isCommandTool(call) && outsidePaths.length > 0 && !commandNeedsReview
    if (needsOperationPermission(call, outsidePaths, commandNeedsReview)) {
      const key = operationKey(call)
      const remembered = this.sessionOperations.get(session.id)?.has(key)
      if (remembered) commandGrantDecision = 'session'
      else {
        const summary = operationSummary(call)
        const pathDetail = outsidePaths.length ? `检测到当前工作区之外的变更路径：${outsidePaths.slice(0, 3).join('、')}。` : '该操作需要额外授权。'
        const decision = await this.request({
          kind: 'operation',
          target: call.name,
          operation: summary,
          detail: `${pathDetail}该命令包含写入、删除、提权或其他高风险动作，需要授权后执行。仅开放本次涉及的目录。`,
        })
        this.audit({ category: 'sandbox', sessionId: session.id, tool: call.name, decision: 'authorization', grant: decision, kind: 'operation', targets: outsidePaths })
        if (decision === 'deny') throw new PermissionDeniedError(`用户拒绝了高风险操作：${call.name}`)
        commandGrantDecision = decision
        if (decision === 'session') {
          const grants = this.sessionOperations.get(session.id) || new Set<string>()
          grants.add(key)
          this.sessionOperations.set(session.id, grants)
        }
      }
    }
    const commandRoots = [...new Set([...outsidePaths.map(grantRoot), ...temporaryPaths.map(systemTemporaryRoot)])]
    const sandboxReadOnlyRoots = lowRiskCommand ? outsidePaths.map(grantRoot) : []
    if (temporaryPaths.length) this.audit({ category: 'sandbox', sessionId: session.id, tool: call.name, decision: 'allow', kind: 'temporary-command', targets: temporaryPaths })
    if (lowRiskCommand) this.audit({ category: 'sandbox', sessionId: session.id, tool: call.name, decision: 'allow', kind: 'low-risk-command', targets: outsidePaths })
    if (commandGrantDecision === 'session' && commandRoots.length) {
      const grants = this.sessionRoots.get(session.id) || new Set<string>()
      for (const root of commandRoots) grants.add(root)
      this.sessionRoots.set(session.id, grants)
    }
    return {
      roots: [...new Set([...effectiveRoots, ...commandRoots])],
      sandboxReadOnlyRoots,
      allowHighRisk: Boolean((commandGrantDecision && outsidePaths.length)
        || (temporaryPaths.length && !outsidePaths.length && commandNeedsReview && !hasAlwaysBlockedHighRiskCommand(call))),
      fullAccess: false,
    }
  }
}
