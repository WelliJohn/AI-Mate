/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import path from 'node:path'
import QRCode from 'qrcode'
import type { ModelTool } from '../agent/model'
import { createDocument, editDocument, type DocumentInput, type DocumentReplacement } from './documents'
import { containsSensitiveCommandInput, insideRoot, isSensitivePath, resolveAuthorizedPath } from '../services/security'
import { createWorkspaceTemporaryDirectory } from '../services/workspace-temp'
import { extractDocumentText, extractPdfTextByPage } from './extract'
import { extractPdfPages, mergePdfs } from './pdf'
import { webFetch } from './web-fetch'
import { getPlatformAdapter } from '../platform'
import { withPowerShellBom } from '../platform/powershell'
import { buildSandboxEnv } from './sandbox-env'

const platform = getPlatformAdapter()
const isWindows = process.platform === 'win32'
const isMac = process.platform === 'darwin'

const shellInlineCommandLimit = 256 * 1024
const shellCommandLimit = 8 * 1024 * 1024
const shellCommandChunkSize = 64 * 1024
const commandOutputLimit = 1024 * 1024

export interface LocalFileRecord {
  path: string
  created: boolean
  purpose: 'intermediate' | 'result'
  automatic?: boolean
}

export interface WorkspaceSnapshotCache {
  workspace: string
  snapshot: Map<string, WorkspaceFileState>
}

export interface LocalToolContext {
  workspace: string
  roots: string[]
  allowShell: boolean
  allowHighRisk?: boolean
  fullAccess?: boolean
  documentFontScale?: number
  dependencyRoot?: string
  signal?: AbortSignal
  onFile?: (file: LocalFileRecord) => void
  snapshotCache?: WorkspaceSnapshotCache
  readFiles?: string[]
  readResourceRoots?: string[]
  /** 命令沙箱中只读、不可写的目录；其余 roots 仍按原规则可写 */
  sandboxReadOnlyRoots?: string[]
}

const pathSchema = { type: 'object', properties: { path: { type: 'string', description: '相对当前工作区的路径，也可以是授权目录内的绝对路径' } }, required: ['path'] }

function resolveReadPath(input: string, context: LocalToolContext): string {
  const target = resolveAuthorizedPath(input, context.workspace, [...context.roots, ...(context.readResourceRoots || [])])
  if (!context.readFiles || context.fullAccess) return target
  const allowed = context.readFiles.flatMap((file) => {
    try { return [path.resolve(file), fs.realpathSync(file)] } catch { return [path.resolve(file)] }
  })
  const resourceAllowed = (context.readResourceRoots || []).some((root) => insideRoot(target, root))
  if (!allowed.includes(target) && !resourceAllowed) throw new Error('当前任务默认仅读取用户上传的附件；如需结合其他工作区文件，请在问题中明确说明')
  return target
}

const documentSchema = {
  type: 'object',
  properties: {
    title: { type: 'string', description: '准确概括用户所需答案的标题，不使用无关或空泛标题' },
    filename: { type: 'string', description: '含正确扩展名的输出文件路径' },
    format: { type: 'string', enum: ['docx', 'pptx', 'xlsx', 'pdf', 'md'] },
    sections: {
      type: 'array',
      description: '按用户原始问题和真实意图组织答案，结论优先，只保留直接相关内容，不堆砌资料或机械添加章节',
      items: {
        type: 'object',
        properties: {
          heading: { type: 'string', description: '服务于用户所需答案的章节标题，只填写标题文本；Word 中会直接排成标题，不要包含 JSON 或字段名' },
          content: { type: 'string', description: '直接回答用户问题的纯正文，不要放入 JSON 字符串、heading/content 等字段名、内部分析、工具调用、生成过程、无关背景或重复内容' },
          bullets: { type: 'array', description: '支撑答案所必需的要点，不写空泛套话或未经要求的扩展建议', items: { type: 'string' } },
        },
      },
    },
    rows: { type: 'array', description: '仅提供支撑答案所必需的数据，不要倾倒无关原始数据', items: { type: 'object', additionalProperties: true } },
    images: {
      type: 'array',
      description: '可选配图（PDF / PPTX 生效）：最多 8 张，只放与答案直接相关的图示；每项为 {path,data,caption} 对象，path 为工作区内的 PNG/JPEG 路径，data 为图片 data URL（二选一），caption 为图注',
      maxItems: 8,
      items: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '工作区内的 PNG/JPEG 图片路径' },
          data: { type: 'string', description: '图片 data URL（data:image/png;base64,...）；与 path 二选一' },
          caption: { type: 'string', description: '图注文字，简要说明图片展示的内容' },
        },
        additionalProperties: false,
      },
    },
  },
  required: ['title', 'filename', 'format'],
}

export const LOCAL_TOOLS: ModelTool[] = [
  { name: 'list_files', description: '列出授权工作区内的文件和子目录', inputSchema: pathSchema },
  { name: 'read_file', description: '读取授权工作区内的文本文件，最大 1MB', inputSchema: pathSchema },
  { name: 'extract_document', description: '提取 Word/PPT/Excel/PDF/文本附件内容用于分析', inputSchema: pathSchema },
  { name: 'parse_pdf', description: '使用内置 PDF 引擎在本地解析 PDF 文本，支持按页提取（pages 指定页码或 first 提取前 N 页），返回带分页标记的文本和总页数，不上传文件；扫描件等无法提取文字的 PDF 请改用 ocr_document。大文件建议分段按页读取避免截断', inputSchema: { type: 'object', properties: { path: { type: 'string', description: '授权工作区内的 PDF 文件路径' }, pages: { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 1, maxItems: 200, description: '可选，指定要解析的页码（从 1 开始），最多 200 页' }, first: { type: 'integer', minimum: 1, maximum: 200, description: '可选，仅解析前 N 页；与 pages 同时提供时以 pages 为准' } }, required: ['path'], additionalProperties: false } },
  { name: 'write_file', description: '在授权工作区内创建或覆盖 UTF-8 文本文件。参数必须是符合 Schema 的 JSON 对象，不要使用代码围栏。临时脚本、草稿、抓取的原始数据、中间转换结果等非最终交付物必须将 purpose 设为 intermediate（任务结束后会自动删除，不会展示给用户）；只有用户最终需要保留的交付文件才设为 result。content 必须正确转义换行、双引号和反斜杠', strict: true, inputSchema: { type: 'object', properties: { path: { type: 'string', description: '目标文件路径' }, content: { type: 'string', description: '完整文件内容，允许空字符串；换行、双引号和反斜杠必须按 JSON 规则转义' }, purpose: { type: 'string', enum: ['intermediate', 'result'], description: 'intermediate 为任务成功后自动清理、不展示给用户的过程文件（脚本/草稿/原始数据/中间产物），result 为保留并在结果文件中展示的最终交付文件' } }, required: ['path', 'content', 'purpose'], additionalProperties: false } },
  { name: 'generate_qr_code', description: '将文本、链接、联系方式或配置内容生成真实 PNG 二维码，全程在本地完成。content 为扫码后看到的内容；path 可选，必须是工作区内的 .png 文件，默认 qrcode.png；size 默认 512，margin 默认 2', strict: true, inputSchema: { type: 'object', properties: { content: { type: 'string', maxLength: 2000, description: '二维码承载的非空文本或链接' }, path: { type: 'string', description: '可选输出 PNG 路径，默认 qrcode.png' }, size: { type: 'integer', minimum: 128, maximum: 1024, description: '图片边长像素，默认 512' }, margin: { type: 'integer', minimum: 0, maximum: 8, description: '留白模块数，默认 2' } }, required: ['content'], additionalProperties: false } },
  { name: 'search_files', description: '按文件名或文本内容检索工作区，忽略 .git 和 node_modules', inputSchema: { type: 'object', properties: { query: { type: 'string' }, path: { type: 'string' } }, required: ['query'] } },
  { name: 'batch_read_files', description: '一次读取授权工作区内多个文本文件（最多 20 个），每个文件最大 1MB，返回带路径标记的内容；适合需要同时阅读多份资料时使用，减少往返。读取失败不影响其他文件', inputSchema: { type: 'object', properties: { paths: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 20, description: '要读取的文件路径数组，最多 20 个' } }, required: ['paths'], additionalProperties: false } },
  { name: 'batch_extract_documents', description: '一次提取多个 Word/PPT/Excel/PDF/文本附件内容（最多 10 个），返回带路径标记的文本；适合批量分析多份文档。提取失败不影响其他文件', inputSchema: { type: 'object', properties: { paths: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 10, description: '要提取的文档路径数组，最多 10 个' } }, required: ['paths'], additionalProperties: false } },
  { name: 'batch_write_files', description: '一次写入多个 UTF-8 文本文件（最多 20 个）。每个文件独立指定 path/content/purpose，purpose 规则同 write_file：intermediate 为自动清理的过程文件，result 为最终交付文件。适合一次生成多个文件', inputSchema: { type: 'object', properties: { files: { type: 'array', items: { type: 'object', properties: { path: { type: 'string', description: '目标文件路径' }, content: { type: 'string', description: '文件内容' }, purpose: { type: 'string', enum: ['intermediate', 'result'], description: 'intermediate 为过程文件，result 为交付文件' } }, required: ['path', 'content', 'purpose'], additionalProperties: false }, minItems: 1, maxItems: 20 } }, required: ['files'], additionalProperties: false } },
  { name: 'create_document', description: '生成真实的 Word/PowerPoint/Excel/PDF/Markdown 办公交付物。先根据用户原始问题整理所需答案，只保留直接相关的结论、依据和必要行动，不写入执行过程、内部分析、无关资料或重复内容', inputSchema: documentSchema },
  { name: 'edit_document', description: '编辑已有 DOCX、PPTX 或 XLSX 并另存结果。Word 使用 {{占位符}} 填充；PPT 和 Excel 支持普通文本替换；不覆盖源文件', inputSchema: { type: 'object', properties: { path: { type: 'string', description: '源文档路径' }, output: { type: 'string', description: '新的输出文档路径，扩展名须与源文件相同' }, replacements: { type: 'array', items: { type: 'object', properties: { find: { type: 'string', description: 'Word 占位符名称或要替换的文本' }, replacement: { type: 'string', description: '替换后的文本' } }, required: ['find', 'replacement'] } } }, required: ['path', 'output', 'replacements'], additionalProperties: false } },
  { name: 'merge_pdf', description: '使用内置 PDF 库将 2 至 20 个 PDF 按顺序合并为新文件，不修改原文件', inputSchema: { type: 'object', properties: { paths: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 20 }, output: { type: 'string', description: '新的 .pdf 输出路径' } }, required: ['paths', 'output'], additionalProperties: false } },
  { name: 'extract_pdf_pages', description: '使用内置 PDF 库按 1 起始页码提取页面并另存新 PDF，可重排页面，不修改原文件', inputSchema: { type: 'object', properties: { path: { type: 'string' }, output: { type: 'string', description: '新的 .pdf 输出路径' }, pages: { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 1, maxItems: 500 } }, required: ['path', 'output', 'pages'], additionalProperties: false } },
  { name: 'ocr_document', description: '使用系统本机 OCR 在离线状态识别图片或 PDF 中的文字（macOS 用 Vision，Windows 用内置 Windows.Media.Ocr），支持中英文及常见语言，不上传文件；仅做路径校验、执行审计和离线识别，PDF 默认最多识别前 20 页，也可指定页码', inputSchema: { type: 'object', properties: { path: { type: 'string', description: '授权工作区内的图片或 PDF 路径' }, pages: { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 1, maxItems: 20, description: '可选 PDF 页码，从 1 开始，最多 20 页' } }, required: ['path'], additionalProperties: false } },
  { name: 'web_fetch', description: '独立只读 HTTP 抓取工具，不调用 Shell 或 curl。通过 GET 拉取远程网页、文本或在线 PDF，自动去除广告、导航、脚本和样式并输出清洗后的 Markdown；默认禁止内网地址，支持重定向、超时重试和下载大小限制。返回 title、url、content、status_code、warning 的 JSON 对象', strict: true, inputSchema: { type: 'object', properties: { url: { type: 'string', description: '完整的 http:// 或 https:// 网页/PDF 地址' }, timeout: { type: 'integer', minimum: 100, maximum: 120000, description: '单次请求超时毫秒数，默认 20000' }, user_agent: { type: 'string', description: '可选 HTTP User-Agent，默认使用基础浏览器 UA' }, max_content_length: { type: 'integer', minimum: 1024, maximum: 20971520, description: '最大下载字节数，默认 5242880，最大 20MB' }, allow_local_urls: { type: 'boolean', description: '是否允许访问内网地址，默认 false；开启属于高风险操作' } }, required: ['url'], additionalProperties: false } },
  { name: 'python_run', description: '在独立沙箱中运行 Python，隔离文件视图、网络可控、资源有限。开源版本不内嵌 Python，将回退到系统 python3，请确保已安装。参数必须是符合 Schema 的 JSON 对象，不要使用代码围栏；code 是单个非空 Python 代码字符串，换行、双引号和反斜杠必须正确转义；network 默认 true', strict: true, inputSchema: { type: 'object', properties: { code: { type: 'string', description: '完整 Python 代码，不是字符串化 JSON 或代码围栏' }, network: { type: 'boolean', description: '是否允许联网，默认 true' }, cwd: { type: 'string', description: '可选，授权工作区内的执行目录' } }, required: ['code'], additionalProperties: false } },
  { name: 'shell_exec', description: '在独立沙箱中执行 zsh/bash 命令，锁定 cwd、不加载用户环境和别名、检查 sudo/rm -rf/内网扫描等高风险命令；command 为完整 shell 字符串，最大 8MB，超过 256KB 时自动分块拼接为临时脚本并完整执行，不要手动拆散 Shell 语法；node/npm/npx/python3 默认使用应用内嵌运行时；network 默认 true', inputSchema: { type: 'object', properties: { command: { type: 'string', description: '完整 Shell 命令，最大 8MB；超长命令由应用自动分块拼接执行' }, shell: { type: 'string', enum: ['zsh', 'bash'] }, network: { type: 'boolean' }, cwd: { type: 'string' } }, required: ['command'], additionalProperties: false } },
  { name: 'run_command', description: '兼容旧版原子命令工具；优先使用 python_run 或 shell_exec。在受限环境执行开发命令（git/node/npm/npx/python，macOS 经 Seatbelt 沙箱、Windows 经白名单与工作区边界约束），不经过 shell 拼接，网络与宿主机一致，第三方依赖安装到应用托管目录，禁止目录外写入；Node/npm/npx 使用应用内置运行时，Python 使用系统解释器', inputSchema: { type: 'object', properties: { command: { type: 'string', enum: ['git', 'node', 'npm', 'npx', 'python3', 'python', 'zsh', 'bash', 'powershell', 'pwsh'] }, args: { type: 'array', items: { type: 'string' }, description: '逐项传递的命令参数，不要拼接成 shell 命令' }, cwd: { type: 'string' }, network: { type: 'boolean' } }, required: ['command', 'args'] } },
]

/**
 * 按当前平台返回模型可见的工具契约：Windows 上 shell_exec 实际由 PowerShell 执行，
 * 需把描述与 shell 枚举同步改为 PowerShell，避免模型按 POSIX 语法生成必然失败的脚本；
 * 其余工具与 mac 完全一致。执行层对 shell 字段的差异本身不敏感（Windows 固定走 PowerShell）。
 */
export function platformLocalTools(): ModelTool[] {
  if (!isWindows) return LOCAL_TOOLS
  return LOCAL_TOOLS.map((tool) => {
    if (tool.name === 'shell_exec') {
      const baseSchema = tool.inputSchema as { type: string; properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean }
      return {
        ...tool,
        description: '在受限环境中执行 Windows PowerShell 命令，锁定 cwd、不加载用户配置、检查提权/格式化/计划任务等高风险命令；command 为完整 PowerShell 字符串，最大 8MB，超过 256KB 时自动分块拼接为临时 .ps1 脚本并完整执行，不要手动拆散；node/npm/npx/python 默认使用应用托管或系统运行时；network 默认 true',
        inputSchema: {
          ...baseSchema,
          properties: {
            ...baseSchema.properties,
            shell: { type: 'string', enum: ['powershell', 'pwsh'] },
          },
        },
      }
    }
    if (tool.name === 'python_run') {
      return {
        ...tool,
        description: '在受限环境中运行 Python，锁定 cwd 与资源上限，网络可控。Windows 使用系统 Python（自动识别 python.org 安装目录、py 启动器与受信 PATH），未安装时请从 python.org 或 Microsoft Store 安装 Python 3；参数必须是符合 Schema 的 JSON 对象，不要使用代码围栏；code 是单个非空 Python 代码字符串，换行、双引号和反斜杠必须正确转义；network 默认 true',
      }
    }
    return tool
  })
}

function requiredString(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`工具参数 ${name} 必须是非空字符串`)
  return value
}

export function normalizeCommandArguments(value: unknown): string[] {
  const normalize = (items: unknown[]) => items.slice(0, 50).map((item) => String(item))
  if (Array.isArray(value)) return normalize(value)
  if (typeof value !== 'string' || !value.trim()) return []
  try {
    const parsed = JSON.parse(value) as unknown
    if (Array.isArray(parsed)) return normalize(parsed)
  } catch { return [value] }
  return [value]
}

interface WorkspaceFileState {
  size: number
  mtimeMs: number
  ctimeMs: number
}

async function snapshotWorkspaceFiles(workspace: string): Promise<Map<string, WorkspaceFileState>> {
  const files = new Map<string, WorkspaceFileState>()
  const skippedDirectories = new Set(['.git', '.aimate', 'node_modules', '__pycache__', 'uploads'])
  let visited = 0
  const walk = async (directory: string): Promise<void> => {
    if (visited >= 5000) return
    let entries: fs.Dirent[]
    try { entries = await fs.promises.readdir(directory, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (visited >= 5000) break
      if (entry.isSymbolicLink() || entry.name === '.DS_Store') continue
      const target = path.join(directory, entry.name)
      if (isSensitivePath(target)) continue
      if (entry.isDirectory()) {
        if (!skippedDirectories.has(entry.name)) {
          visited += 1
          await walk(target)
        }
        continue
      }
      if (!entry.isFile()) continue
      visited += 1
      try {
        const stat = await fs.promises.stat(target)
        if (stat.isFile()) files.set(target, { size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs })
      } catch { continue }
    }
  }
  await walk(workspace)
  return files
}

const automaticIntermediatePatterns = [
  /(?:^|[_\-.])(?:temp|tmp|cache|backup|bak|old|copy|scratch|draft|副本|临时|缓存|备份|草稿)(?:[_\-.]|$)/i,
  /^~\$/,
  /\.(?:tmp|temp|cache|bak|old|swp|log|pyc|pyo|class|o|obj|dmp)$/i,
]
const automaticIntermediateExtensions = new Set(['log', 'tmp', 'temp', 'cache', 'bak', 'old', 'swp', 'lock', 'pyc', 'pyo', 'class', 'o', 'obj', 'dmp', 'crdownload'])
const automaticJunkNames = new Set(['.ds_store', 'thumbs.db', 'desktop.ini', '.localized'])
const readOnlyGitCommands = new Set(['status', 'diff', 'log', 'show', 'ls-files', 'branch', 'remote', 'rev-parse', 'rev-list', 'cat-file', 'blame', 'describe', 'stash list', 'for-each-ref'])

function looksLikeIntermediateFile(target: string): boolean {
  const name = path.basename(target)
  const lower = name.toLowerCase()
  if (automaticJunkNames.has(lower)) return true
  if (automaticIntermediateExtensions.has(path.extname(lower).slice(1))) return true
  return automaticIntermediatePatterns.some((pattern) => pattern.test(name))
}

async function collectGeneratedFiles(workspace: string, before: Map<string, WorkspaceFileState>, onFile?: (file: LocalFileRecord) => void): Promise<Map<string, WorkspaceFileState>> {
  const after = await snapshotWorkspaceFiles(workspace)
  if (!onFile) return after
  let collected = 0
  for (const [target, current] of after) {
    if (collected >= 100) break
    const previous = before.get(target)
    if (previous && previous.size === current.size && previous.mtimeMs === current.mtimeMs && previous.ctimeMs === current.ctimeMs) continue
    onFile({ path: target, created: !previous, purpose: looksLikeIntermediateFile(target) ? 'intermediate' : 'result', automatic: true })
    collected += 1
  }
  return after
}

function embeddedNpmCli(command: 'npm' | 'npx'): string {
  return path.join(path.dirname(require.resolve('npm')), 'bin', command === 'npm' ? 'npm-cli.js' : 'npx-cli.js')
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

async function prepareRuntimeBin(temporary: string): Promise<string> {
  const runtimeBin = path.join(temporary, 'runtime-bin')
  await fs.promises.mkdir(runtimeBin, { recursive: true })
  const launchers: Array<[string, string?]> = [['node'], ['npm', embeddedNpmCli('npm')], ['npx', embeddedNpmCli('npx')]]
  await Promise.all(launchers.map(async ([name, script]) => {
    if (isWindows) {
      // Windows .cmd 启动器：用 ELECTRON_RUN_AS_NODE 把 Electron 当纯 Node 运行，参数原样透传。
      const cmdName = `${name}.cmd`
      const scriptArg = script ? `"${script}" ` : ''
      const content = `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${process.execPath}" ${scriptArg}%*\r\n`
      await fs.promises.writeFile(path.join(runtimeBin, cmdName), content, { mode: 0o700 })
    } else {
      const content = `#!/bin/sh\nELECTRON_RUN_AS_NODE=1\nexport ELECTRON_RUN_AS_NODE\nexec ${shellQuote(process.execPath)} ${script ? `${shellQuote(script)} ` : ''}"$@"\n`
      const target = path.join(runtimeBin, name)
      await fs.promises.writeFile(target, content, { mode: 0o700 })
    }
  }))
  return runtimeBin
}

export async function prepareShellCommand(command: string, argsList: string[], temporary: string): Promise<{ args: string[]; display: string }> {
  const posixInline = (command === 'zsh' || command === 'bash') && argsList.at(-2) === '-c' ? argsList.at(-1) : undefined
  const powershellInline = (command === 'powershell' || command === 'pwsh') && argsList.at(-2) === '-Command' ? argsList.at(-1) : undefined
  const inline = posixInline ?? powershellInline
  if (inline === undefined) return { args: argsList, display: `$ ${command} ${argsList.join(' ')}` }
  const bytes = Buffer.byteLength(inline, 'utf8')
  if (bytes > shellCommandLimit) throw new Error('Shell 命令超过 8MB 上限，请改为读取工作区脚本或数据文件')
  if (bytes <= shellInlineCommandLimit) return { args: argsList, display: `$ ${command} ${argsList.join(' ')}` }
  // 超长命令分块拼接为临时脚本。Windows CreateProcess 命令行硬上限约 32K 字符，
  // 超过 256KB 的内联 -Command 必然启动失败，改用 -File 执行 .ps1；POSIX 侧写 .sh。
  const scriptPath = path.join(temporary, isWindows ? 'command.ps1' : 'command.sh')
  // Windows PowerShell 5.1 的 -File 按 ANSI 读取无 BOM 脚本，中文命令/路径会乱码；
  // 分块写入前先补 UTF-8 BOM，保证超长脚本与短命令行为一致。
  const content = Buffer.from(isWindows ? withPowerShellBom(inline) : inline, 'utf8')
  for (let offset = 0; offset < content.length; offset += shellCommandChunkSize) {
    const chunk = content.subarray(offset, Math.min(offset + shellCommandChunkSize, content.length))
    if (offset === 0) await fs.promises.writeFile(scriptPath, chunk)
    else await fs.promises.appendFile(scriptPath, chunk)
  }
  const flags = argsList.slice(0, -2)
  const chunks = Math.ceil(content.length / shellCommandChunkSize)
  const runner = isWindows ? ['-ExecutionPolicy', 'Bypass', '-File'] : flags
  const finalFlags = isWindows ? [...flags, ...runner] : runner
  return { args: [...finalFlags, scriptPath], display: `$ ${command} <临时脚本>（超长命令已按 64KB 分块拼接，共 ${chunks} 块，${bytes} bytes）` }
}

function commandErrorGuidance(output: string): string {
  if (/Cannot find module/.test(output)) return '\n排查提示：未找到 Node 模块。请检查配置中的脚本路径和依赖安装目录；路径包含空格时，请在配置中分别填写 command 与 args，不要拼接未转义的命令字符串。'
  return ''
}

export function isHighRiskShellCommand(command: string): boolean {
  const forbidden = [
    /(?:^|[;&|]\s*)(?:sudo|su|doas)\b/i,
    /\brm\s+-[^\s;]*r[^\s;]*f|\brm\s+-[^\s;]*f[^\s;]*r/i,
    /\b(?:dd|mkfs|diskutil|hdiutil|shutdown|reboot|halt|poweroff)\b/i,
    /\b(?:nmap|masscan|zmap|arp-scan|nuclei|nikto)\b/i,
    /\bnc\s+-[a-z]*[zl]/i,
    /(?:^|[;&|]\s*)(?:launchctl|chmod\s+[0-7]{4}000|chown)\b/i,
    // Windows / PowerShell 高危动作：提权、注册表/服务/计划任务篡改、格式化与卷删除、
    // 执行策略绕过、脚本下载执行（IEX(New-Object Net.WebClient)...）、强制递归删除。
    /\b(?:Remove-Item|rm|del|erase)\b[^\n;|]*(?:-Recurse|-r\b)[^\n;|]*(?:-Force|-f\b)/i,
    // 只拦截真正的卷格式化；裸词 format 会误伤 `git log --format=…`、`npm run format`
    // 这类合法命令，因此限定 Format-Volume / diskpart 与 `format C:` 形式。
    /\b(?:Format-Volume|Clear-Disk|Remove-Partition|diskpart)\b/i,
    /(?:^|[;&|]\s*)format(?:\.com)?\s+[a-zA-Z]:/i,
    /\b(?:Set-ExecutionPolicy|Bypass)\b/i,
    /\b(?:Invoke-Expression|iex)\b[^\n;|]*\b(?:DownloadString|WebClient|Invoke-WebRequest|curl|wget)\b/i,
    /\b(?:New-Service|Set-Service|Register-ScheduledTask)\b/i,
    /\bsc\.exe\s+(?:create|config)\b/i,
    /\bschtasks\s+\/(?:create|change)\b/i,
    /\b(?:reg(?:\.exe)?\s+(?:add|delete|import)|Set-ItemProperty)\b[^\n;|]*(?:Run|Winlogon)/i,
    /\b(?:Stop-Computer|Restart-Computer|shutdown\.exe)\b/i,
    /\b(?:netsh\s+advfirewall|Set-NetFirewallProfile|Disable-NetAdapter)\b/i,
  ]
  return forbidden.some((pattern) => pattern.test(command))
}

function validateShellCommand(command: string): void {
  if (isHighRiskShellCommand(command)) throw new Error('命令包含不允许的高风险操作，请移除 sudo、rm -rf、磁盘格式化、关机或内网扫描等内容')
}

function validateReadOnlyGit(argsList: string[]): void {
  const optionSeparator = argsList.indexOf('--')
  const beforeOptions = optionSeparator >= 0 ? argsList.slice(0, optionSeparator) : argsList
  const args = beforeOptions.filter((arg) => !arg.startsWith('-'))
  const command = args.slice(0, 2).join(' ')
  const single = args[0]
  if (readOnlyGitCommands.has(command) || (single && readOnlyGitCommands.has(single))) return
  throw new Error(`Git ${single || '命令'} 不是只读操作，默认白名单仅允许 status、diff、log、show 等查询命令`)
}

const pythonRunLimits = `import resource
for name, hard in [
  (resource.RLIMIT_CPU, 120),
  (resource.RLIMIT_FSIZE, 100 * 1024 * 1024),
  (resource.RLIMIT_NOFILE, 256),
]:
  try:
    current, maximum = resource.getrlimit(name)
    limit = min(hard, current)
    if maximum != resource.RLIM_INFINITY:
      limit = min(limit, maximum)
    resource.setrlimit(name, (limit, limit))
  except OSError:
    pass
`

// 解析嵌入式 Python 运行时路径；开源包默认不内嵌（284M 不入库），找不到时返回 null，
// 由调用方回退到系统 python3，避免因缺少内嵌运行时而整体失败。Windows 无内嵌布局，直接跳过。
export function resolveEmbeddedPython(): string | null {
  if (isWindows) return null
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  const candidates = [
    resourcesPath ? path.join(resourcesPath, 'python', 'bin', 'python3.11') : '',
    path.resolve(__dirname, '../../../resources/python/bin/python3.11'),
  ].filter(Boolean)
  const executable = candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile())
  return executable ?? null
}

// 解析系统 Python：具体探测规则由平台适配器提供
// （mac/Linux 在可信 PATH 找 python3；Windows 探测 Python3xx 安装目录、py 启动器与受信 PATH）。
function resolveSystemPython(): string | null {
  return platform.findSystemPython()
}

/** 是否为 Windows 的 py 启动器（需要补 -3 选择 Python 3）。 */
function isPyLauncher(executable: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32' && /(?:^|[\\/])py\.exe$/i.test(executable)
}

/**
 * 组装 Python 解释器参数。
 *
 * Windows 的 py.exe 启动器只接受自己的参数在最前面：`py -3 -B -c "..."`。
 * 旧实现把 -B 放在 -3 之前（`py -B -3 …`），py 会把 -B 当成未知的启动器选项而失败，
 * 导致没装 python.org 标准路径、只命中 py 启动器的机器无法执行 python_run。
 */
export function buildPythonInvocation(
  executable: string,
  argsList: string[],
  platform: NodeJS.Platform = process.platform,
): string[] {
  const launcherPrefix = isPyLauncher(executable, platform) ? ['-3'] : []
  const inlineCode = argsList[0] === '-c' && argsList[1]
  const args = inlineCode
    ? ['-c', platform === 'win32' ? argsList[1] : `${pythonRunLimits}${argsList[1]}`, ...argsList.slice(2)]
    : argsList
  return [...launcherPrefix, '-B', ...args]
}

// 兼容旧调用：优先内嵌，其次系统 Python；都不可用时才报错。
export function embeddedPythonPath(): string {
  const executable = resolveEmbeddedPython() ?? resolveSystemPython()
  if (!executable) throw new Error(isWindows
    ? '未找到 Python 运行时：请从 python.org 安装 Python（默认安装位置或 py 启动器均可被识别），或从 Microsoft Store 安装后重试'
    : '未找到 Python 运行时：开源版本不内嵌 Python，请先安装系统 python3（如通过 Homebrew 或 python.org）')
  return executable
}

async function runVisionOcr(target: string, pages: number[], workspace: string, signal?: AbortSignal): Promise<string> {
  // OCR 完全由平台适配器提供：mac 走随包 Vision 二进制，Windows 走 WinRT，Linux 明确报错（上层回退视觉模型）。
  return platform.runOcr({ target, pages, workspace, signal })
}

function commandSearchPath(): string {
  // 不继承宿主 PATH、不枚举用户家目录下的版本管理器；Agent 命令只见可信系统/应用运行时。
  // 具体目录由平台适配器提供（mac 与重构前保持一致，Windows 用 System32/Program Files 等）。
  return platform.trustedSearchPath().join(path.delimiter)
}

async function searchFiles(query: string, inputPath: unknown, context: LocalToolContext): Promise<string> {
  const start = resolveReadPath(typeof inputPath === 'string' && inputPath ? inputPath : '.', context)
  const stat = await fs.promises.stat(start)
  if (!stat.isDirectory()) throw new Error('搜索路径必须是目录')
  const lowered = query.toLowerCase()
  const matches: string[] = []
  let visited = 0
  const walk = async (directory: string): Promise<void> => {
    if (matches.length >= 100 || visited > 3000) return
    const entries = await fs.promises.readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      if (matches.length >= 100 || visited > 3000) break
      const target = path.join(directory, entry.name)
      if (['.git', 'node_modules', 'dist', 'out', 'release'].includes(entry.name) || entry.isSymbolicLink() || isSensitivePath(target)) continue
      visited += 1
      if (entry.name.toLowerCase().includes(lowered)) matches.push(`${target}（文件名匹配）`)
      if (entry.isDirectory()) await walk(target)
      else if (entry.isFile() && fs.statSync(target).size <= 512 * 1024 && matches.length < 100) {
        try {
          const content = await fs.promises.readFile(target, 'utf8')
          if (content.includes('\0')) continue
          content.split('\n').forEach((line, index) => {
            if (line.toLowerCase().includes(lowered) && matches.length < 100) matches.push(`${target}:${index + 1}: ${line.trim().slice(0, 300)}`)
          })
        } catch { continue }
      }
    }
  }
  await walk(start)
  return matches.length ? matches.join('\n') : '未找到匹配内容'
}

export async function executeLocalTool(name: string, args: Record<string, unknown>, context: LocalToolContext): Promise<string> {
  if (context.signal?.aborted) throw new Error('任务已取消')
  if (['python_run', 'shell_exec', 'run_command'].includes(name)) {
    const input = name === 'run_command'
      ? [String(args.command || ''), ...normalizeCommandArguments(args.args)].join(' ')
      : String(name === 'python_run' ? args.code || '' : args.command || '')
    if (containsSensitiveCommandInput(input)) throw new Error('密钥、证书和凭证类敏感资源默认禁止访问')
  }
  if (name === 'list_files') {
    const target = resolveReadPath(typeof args.path === 'string' ? args.path : '.', context)
    const entries = await fs.promises.readdir(target, { withFileTypes: true })
    const rows = await Promise.all(entries.filter((entry) => !entry.isSymbolicLink()).slice(0, 500).map(async (entry) => {
      const fullPath = path.join(target, entry.name)
      const stat = await fs.promises.stat(fullPath)
      return `${entry.isDirectory() ? '[目录]' : '[文件]'} ${entry.name}${entry.isFile() ? ` (${stat.size} bytes)` : ''}`
    }))
    return rows.length ? rows.join('\n') : '目录为空'
  }
  if (name === 'read_file') {
    const target = resolveReadPath(requiredString(args.path, 'path'), context)
    const stat = await fs.promises.stat(target)
    if (!stat.isFile()) throw new Error('目标不是文件')
    if (stat.size > 1024 * 1024) throw new Error('文件超过 1MB，请缩小读取范围')
    const content = await fs.promises.readFile(target, 'utf8')
    if (content.includes('\0')) throw new Error('不支持直接读取二进制文件，请使用对应文档工具')
    return content
  }
  if (name === 'extract_document') {
    const target = resolveReadPath(requiredString(args.path, 'path'), context)
    return extractDocumentText(target)
  }
  if (name === 'parse_pdf') {
    const target = resolveReadPath(requiredString(args.path, 'path'), context)
    if (path.extname(target).toLowerCase() !== '.pdf') throw new Error('parse_pdf 仅支持 PDF 文件')
    if (args.pages !== undefined && !Array.isArray(args.pages)) throw new Error('页码必须是数组')
    if (args.first !== undefined && (typeof args.first !== 'number' || !Number.isInteger(args.first) || args.first < 1)) throw new Error('first 必须是大于等于 1 的整数')
    const result = await extractPdfTextByPage(target, { pages: Array.isArray(args.pages) ? args.pages.map((page) => Number(page)) : undefined, first: typeof args.first === 'number' ? args.first : undefined })
    const header = `PDF 共 ${result.totalPages} 页，已解析 ${result.parsedPages} 页`
    const tail = result.parsedPages < result.totalPages ? `\n\n（本 PDF 共 ${result.totalPages} 页，以上仅为部分内容；如需其余页面，请用 pages 指定页码继续解析）` : ''
    if (!result.text.trim()) return `${header}，但未提取到文字内容。该 PDF 可能是扫描件或纯图片，请改用 ocr_document 进行本地文字识别。`
    return `${header}${result.truncated ? '，内容较长已截断' : ''}\n\n${result.text}${tail}`
  }
  if (name === 'batch_read_files' || name === 'batch_extract_documents') {
    const paths = (Array.isArray(args.paths) ? args.paths : []).slice(0, name === 'batch_read_files' ? 20 : 10)
    if (!paths.length) throw new Error('请提供要处理的文件路径数组')
    const toolName = name === 'batch_read_files' ? 'read_file' : 'extract_document'
    const results = await Promise.all(paths.map(async (entry) => {
      const filePath = String(entry)
      try {
        const content = await executeLocalTool(toolName, { path: filePath }, context)
        return `=== ${filePath} ===\n${content}`
      } catch (error) {
        return `=== ${filePath} ===\n（处理失败：${error instanceof Error ? error.message : String(error)}）`
      }
    }))
    return results.join('\n\n')
  }
  if (name === 'batch_write_files') {
    const files = (Array.isArray(args.files) ? args.files : []).slice(0, 20)
    if (!files.length) throw new Error('请提供要写入的文件数组')
    const results: string[] = []
    for (const entry of files) {
      const item = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {}
      const label = String(item.path || '未知文件')
      try {
        const written = await executeLocalTool('write_file', item, context)
        results.push(written)
      } catch (error) {
        results.push(`${label} 写入失败：${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return results.join('\n')
  }
  if (name === 'write_file') {
    const filePath = args.path ?? args.file_path ?? args.filePath ?? args.filename
    const target = resolveAuthorizedPath(requiredString(filePath, 'path'), context.workspace, context.roots, true)
    const created = !fs.existsSync(target)
    const value = args.content ?? args.file_content ?? args.fileContent ?? args.text ?? args.body
    if (typeof value !== 'string') throw new Error('工具参数 content 必须是字符串，可以传空字符串')
    const content = value
    if (Buffer.byteLength(content) > 2 * 1024 * 1024) throw new Error('单次写入不能超过 2MB')
    await fs.promises.mkdir(path.dirname(target), { recursive: true })
    await fs.promises.writeFile(target, content, 'utf8')
    context.onFile?.({ path: target, created, purpose: args.purpose === 'intermediate' ? 'intermediate' : 'result' })
    return `已写入 ${target} (${Buffer.byteLength(content)} bytes)`
  }
  if (name === 'generate_qr_code') {
    const content = requiredString(args.content, 'content')
    if (Buffer.byteLength(content, 'utf8') > 2000) throw new Error('二维码内容不能超过 2000 字节')
    const output = typeof args.path === 'string' && args.path.trim() ? args.path : 'qrcode.png'
    if (path.extname(output).toLowerCase() !== '.png') throw new Error('二维码输出路径必须使用 .png 扩展名')
    const target = resolveAuthorizedPath(output, context.workspace, context.roots, true)
    const size = args.size === undefined ? 512 : Number(args.size)
    const margin = args.margin === undefined ? 2 : Number(args.margin)
    if (!Number.isInteger(size) || size < 128 || size > 1024) throw new Error('二维码尺寸必须是 128 至 1024 的整数')
    if (!Number.isInteger(margin) || margin < 0 || margin > 8) throw new Error('二维码留白必须是 0 至 8 的整数')
    const created = !fs.existsSync(target)
    await fs.promises.mkdir(path.dirname(target), { recursive: true })
    await QRCode.toFile(target, content, { width: size, margin, errorCorrectionLevel: 'M' })
    context.onFile?.({ path: target, created, purpose: 'result' })
    return `二维码已生成：${target}`
  }
  if (name === 'search_files') return searchFiles(requiredString(args.query, 'query'), args.path, context)
  if (name === 'create_document') {
    let created = false
    const target = await createDocument(args as DocumentInput, context.workspace, context.roots, context.documentFontScale, (output) => { created = !fs.existsSync(output) })
    context.onFile?.({ path: target, created, purpose: 'result' })
    return target
  }
  if (name === 'edit_document') {
    const source = resolveReadPath(requiredString(args.path, 'path'), context)
    const target = resolveAuthorizedPath(requiredString(args.output, 'output'), context.workspace, context.roots, true)
    const replacements: DocumentReplacement[] = (Array.isArray(args.replacements) ? args.replacements : []).slice(0, 100).map((rule) => {
      const value = rule && typeof rule === 'object' ? rule as Record<string, unknown> : {}
      return { find: String(value.find || ''), replacement: String(value.replacement ?? '') }
    })
    const created = !fs.existsSync(target)
    await editDocument(source, target, replacements)
    context.onFile?.({ path: target, created, purpose: 'result' })
    return `已生成编辑后的文档：${target}`
  }
  if (name === 'merge_pdf') {
    const sources = (Array.isArray(args.paths) ? args.paths : []).slice(0, 20).map((source) => resolveReadPath(requiredString(source, 'paths'), context))
    const target = resolveAuthorizedPath(requiredString(args.output, 'output'), context.workspace, context.roots, true)
    const created = !fs.existsSync(target)
    await mergePdfs(sources, target)
    context.onFile?.({ path: target, created, purpose: 'result' })
    return `已合并 ${sources.length} 个 PDF：${target}`
  }
  if (name === 'extract_pdf_pages') {
    const source = resolveReadPath(requiredString(args.path, 'path'), context)
    const target = resolveAuthorizedPath(requiredString(args.output, 'output'), context.workspace, context.roots, true)
    const pages = (Array.isArray(args.pages) ? args.pages : []).slice(0, 500).map((page) => Number(page))
    const created = !fs.existsSync(target)
    await extractPdfPages(source, pages, target)
    context.onFile?.({ path: target, created, purpose: 'result' })
    return `已提取 ${new Set(pages).size} 页 PDF：${target}`
  }
  if (name === 'web_fetch') {
    const result = await webFetch({ url: typeof args.url === 'string' ? args.url : '', timeout: typeof args.timeout === 'number' ? args.timeout : undefined, user_agent: typeof args.user_agent === 'string' ? args.user_agent : undefined, max_content_length: typeof args.max_content_length === 'number' ? args.max_content_length : undefined, allow_local_urls: args.allow_local_urls === true })
    return JSON.stringify(result)
  }
  if (name === 'python_run') {
    return executeLocalTool('run_command', { command: 'python3', args: ['-c', requiredString(args.code, 'code')], cwd: typeof args.cwd === 'string' ? args.cwd : undefined, network: args.network !== false }, context)
  }
  if (name === 'shell_exec') {
    const command = requiredString(args.command, 'command')
    if (!context.allowHighRisk) validateShellCommand(command)
    if (isWindows) {
      // Windows 走 PowerShell：-NoProfile 不加载用户配置，-Command 执行，命令作为单个参数传入（不拼 shell 字符串）。
      return executeLocalTool('run_command', { command: 'powershell', args: ['-NoProfile', '-NonInteractive', '-Command', command], cwd: typeof args.cwd === 'string' ? args.cwd : undefined, network: args.network !== false }, context)
    }
    const shell = args.shell === 'bash' ? 'bash' : 'zsh'
    const flags = shell === 'zsh' ? ['-f'] : ['--noprofile', '--norc']
    const resourceLimits = 'ulimit -t 120; ulimit -n 256; ulimit -f 102400; '
    return executeLocalTool('run_command', { command: shell, args: [...flags, '-c', `${resourceLimits}${command}`], cwd: typeof args.cwd === 'string' ? args.cwd : undefined, network: args.network !== false }, context)
  }
  if (name === 'ocr_document') {
    const target = resolveReadPath(requiredString(args.path, 'path'), context)
    const stat = await fs.promises.stat(target)
    if (!stat.isFile()) throw new Error('OCR 仅支持图片或 PDF 文件')
    if (stat.size > 100 * 1024 * 1024) throw new Error('OCR 文件不能超过 100MB')
    if (args.pages !== undefined && !Array.isArray(args.pages)) throw new Error('OCR 页码必须是数组')
    const pages = [...new Set((Array.isArray(args.pages) ? args.pages : []).slice(0, 20).map((page) => Number(page)))]
    if (pages.some((page) => !Number.isInteger(page) || page < 1)) throw new Error('OCR 页码必须是从 1 开始的整数')
    return runVisionOcr(target, pages, context.workspace, context.signal)
  }
  if (name === 'run_command') {
    const command = requiredString(args.command, 'command')
    // 跨平台白名单：POSIX 侧保留 zsh/bash，Windows 侧放行 powershell/pwsh 与 .exe 运行时。
    const posixCommands = ['git', 'node', 'npm', 'npx', 'python3', 'zsh', 'bash']
    const windowsCommands = ['git', 'node', 'npm', 'npx', 'python', 'python3', 'powershell', 'pwsh']
    const allowed = isWindows ? windowsCommands : posixCommands
    if (!allowed.includes(command)) throw new Error('命令不在允许列表中')
    const argsList = normalizeCommandArguments(args.args)
    if (argsList.some((item) => item.includes('\0'))) throw new Error('命令参数无效')
    const isShell = isWindows ? command === 'powershell' || command === 'pwsh' : command === 'zsh' || command === 'bash'
    if (!context.allowHighRisk && isShell) validateShellCommand(argsList.filter(Boolean).at(-1) ?? '')
    if (command === 'git') validateReadOnlyGit(argsList)
    if (!context.allowHighRisk && ['npm', 'npx'].includes(command) && ['rm', 'uninstall'].includes(argsList[0])) throw new Error('依赖删除命令已被阻止')
    // mac 必须有 Seatbelt；Windows/Linux 无内核沙箱，依赖上层白名单 + 工作区边界约束。
    if (isMac && !fs.existsSync('/usr/bin/sandbox-exec')) throw new Error('当前系统缺少命令沙箱，已阻止执行')
    const cwd = resolveAuthorizedPath(typeof args.cwd === 'string' && args.cwd ? args.cwd : '.', context.workspace, context.roots)
    const dependencyRoot = resolveAuthorizedPath(context.dependencyRoot || path.join('.aimate', 'dependencies'), context.workspace, [context.workspace], true)
    const pythonPackages = path.join(dependencyRoot, 'python')
    const npmPrefix = path.join(dependencyRoot, 'npm')
    const temporary = await createWorkspaceTemporaryDirectory(context.workspace, 'sandbox-')
    try {
      await Promise.all([pythonPackages, npmPrefix, path.join(dependencyRoot, 'npm-cache'), path.join(dependencyRoot, 'pip-cache')].map((directory) => fs.promises.mkdir(directory, { recursive: true })))
      const filesBefore = context.onFile
        ? (context.snapshotCache && context.snapshotCache.workspace === context.workspace && context.snapshotCache.snapshot.size
          ? context.snapshotCache.snapshot
          : await snapshotWorkspaceFiles(context.workspace))
        : new Map<string, WorkspaceFileState>()
      // 内嵌 Python 目录始终解析（即使本次执行的是 zsh/node），用于注入 PATH，
      // 保证 shell_exec 内的 `python3` 也优先命中内嵌运行时；缺失时回退系统 Python。
      const embeddedPythonBin = resolveEmbeddedPython()
      const isPythonCommand = command === 'python3' || (isWindows && command === 'python')
      const embeddedPython = isPythonCommand ? embeddedPythonBin : null
      const systemPython = isPythonCommand && !embeddedPython ? resolveSystemPython() : null
      const python = embeddedPython ?? systemPython
      if (isPythonCommand && !python) {
        throw new Error(isWindows
          ? '未找到 Python 运行时：请从 python.org 安装 Python（默认安装位置或 py 启动器均可被识别），或从 Microsoft Store 安装后重试'
          : '未找到 Python 运行时：开源版本不内嵌 Python，请先安装系统 python3（如通过 Homebrew 或 python.org）后重试')
      }
      const runtimeBin = await prepareRuntimeBin(temporary)
      const nodeRuntime = ['node', 'npm', 'npx'].includes(command)
      const nodeScript = command === 'npm' ? embeddedNpmCli('npm') : command === 'npx' ? embeddedNpmCli('npx') : undefined
      const shellCommand = await prepareShellCommand(command, argsList, temporary)
      // Windows 下 python 的资源限制参数不适用 POSIX 的 resource 模块，跳过 RLIMIT 前缀；
      // py.exe 启动器需要 -3 在最前，-B 随后，参数顺序由 buildPythonInvocation 统一保证。
      const executableArgs = python
        ? buildPythonInvocation(python, argsList)
        : nodeScript ? [nodeScript, ...argsList] : shellCommand.args
      // Windows 上裸命令名（git/node/python）需依赖 PATH 解析；node 运行时仍用 Electron 自身。
      const executable = python || (nodeRuntime ? process.execPath : command)
      let output = { stdout: '', stderr: '' }
      const writableRoots = [...context.roots, context.workspace, temporary, dependencyRoot]
      const readonlyRoots = context.sandboxReadOnlyRoots || []
      // Windows 子进程必须带上 SystemRoot / ComSpec / PATHEXT 等系统变量，
      // 否则 PowerShell、git 与 npm.cmd 启动器会解析失败；HOME/USERPROFILE 统一指向任务临时目录。
      const runEnv = buildSandboxEnv({
        temporary,
        overrides: {
          PATH: [
            runtimeBin,
            embeddedPythonBin ? path.dirname(embeddedPythonBin) : '',
            isWindows ? npmPrefix : path.join(npmPrefix, 'bin'),
            commandSearchPath(),
          ].filter(Boolean).join(path.delimiter),
          ELECTRON_RUN_AS_NODE: '1',
          HOME: temporary,
          TMPDIR: temporary,
          TEMP: temporary,
          TMP: temporary,
          XDG_CACHE_HOME: path.join(temporary, 'cache'),
          // PYTHONHOME 仅对内嵌运行时设置；系统 Python 注入会导致解释器初始化失败。
          PYTHONHOME: embeddedPython ? path.resolve(embeddedPython, '../..') : undefined,
          // 包目录与 pip 目标仅在内嵌模式下指向托管目录；系统 Python 使用其原生环境。
          PYTHONPATH: embeddedPython ? pythonPackages : undefined,
          PYTHONDONTWRITEBYTECODE: '1',
          PYTHONNOUSERSITE: '1',
          MPLCONFIGDIR: path.join(temporary, 'matplotlib'),
          PIP_TARGET: embeddedPython ? pythonPackages : undefined,
          PIP_CACHE_DIR: path.join(dependencyRoot, 'pip-cache'),
          PIP_DISABLE_PIP_VERSION_CHECK: '1',
          LANG: process.env.LANG || 'en_US.UTF-8',
          GIT_TERMINAL_PROMPT: '0',
          npm_config_prefix: npmPrefix,
          npm_config_cache: path.join(dependencyRoot, 'npm-cache'),
          npm_config_yes: 'false',
        },
      })
      const result = await platform.execSandboxed({
        executable,
        args: executableArgs,
        cwd,
        writableRoots,
        readonlyRoots,
        allowNetwork: args.network !== false,
        env: runEnv,
        timeout: 120000,
        maxBuffer: 8 * 1024 * 1024,
        signal: context.signal,
      })
      output = {
        stdout: result.stdout,
        stderr: result.code && result.code !== 0 ? `${result.stderr}${result.stderr ? '\n' : ''}命令退出码：${result.code}` : result.stderr,
      }
      const afterSnapshot = await collectGeneratedFiles(context.workspace, filesBefore, context.onFile)
      if (context.snapshotCache && context.snapshotCache.workspace === context.workspace) context.snapshotCache.snapshot = afterSnapshot
      const outputText = `${output.stdout}${output.stderr}`
      return `${shellCommand.display}\n${outputText}${commandErrorGuidance(outputText)}`.slice(0, commandOutputLimit) || '命令执行完成'
    } finally {
      await fs.promises.rm(temporary, { recursive: true, force: true })
    }
  }
  throw new Error(`未知本地工具：${name}`)
}
