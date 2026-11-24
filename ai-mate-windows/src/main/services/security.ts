import fs from 'node:fs'
import path from 'node:path'

// Windows 文件系统大小写不敏感，且环境变量（如 %TEMP%）可能携带 8.3 短名
// （RUNNER~1），而 realpath/homedir 返回长名（runneradmin）。比较归属时统一
// 规范化为小写，消除大小写差异；短名经 normalizePath 的 realpathSync 展开为长名。
function comparablePath(value: string): string {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function insideRoot(candidate: string, root: string): boolean {
  const relative = path.relative(comparablePath(root), comparablePath(candidate))
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

export function normalizePath(input: string, base = process.cwd()): string {
  const resolved = path.resolve(base, input)
  let existing = resolved
  while (!fs.existsSync(existing) && existing !== path.dirname(existing)) existing = path.dirname(existing)
  const realExisting = fs.realpathSync(existing)
  return path.join(realExisting, path.relative(existing, resolved))
}

// 仅拦截可能包含私密凭据的资源。公钥、公开证书（crt/cer/der/p7b/p7c）不含私钥，不按敏感文件拦截。
const sensitiveNames = /^(?:\.env(?:\..+)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)|credentials(?:\.json)?|secrets?\.(?:json|ya?ml)|[^/]+\.(?:pem|key|p12|pfx|jks|keystore|kdbx|keychain(?:-db)?|mobileprovision))$/i
const sensitiveDirectories = new Set(['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', 'keychains'])
const publicKeyName = /^id_(?:rsa|dsa|ecdsa|ed25519)\.pub$/i

export function isSensitivePath(input: string): boolean {
  const normalized = path.resolve(input).replace(/\\/g, '/')
  const parts = normalized.split('/')
  const name = (parts.at(-1) || '').toLowerCase()
  // 明确读取公钥是安全的；但不因此开放整个 .ssh 目录。
  if (publicKeyName.test(name)) return false
  const environmentTemplate = /^\.env(?:\..+)?$/.test(name) && /(?:^|\.)(?:example|sample|template|defaults?)$/.test(name)
  return parts.some((part) => sensitiveDirectories.has(part.toLowerCase())) || (!environmentTemplate && sensitiveNames.test(name))
}

export function containsSensitiveCommandInput(value: string): boolean {
  for (const match of value.matchAll(/(?:^|[/\s"'`=(:;,<>])(\.env(?:\.[\w.-]+)?)(?=$|[\s"'`;&|<>()])/gi)) {
    if (isSensitivePath(match[1])) return true
  }
  if (/(?:^|[/\s"'`=(:;,<>])(?:id_(?:rsa|dsa|ecdsa|ed25519)(?!\.pub)|\.netrc|\.npmrc|\.pypirc|\.git-credentials|credentials(?:\.json)?|secrets?\.(?:json|ya?ml))(?=$|[\s"'`;&|<>()])/i.test(value)) return true
  if (/(?:^|[/\s"'`=(:;,<>])[^\s"'`;&|<>()]+\.(?:pem|key|p12|pfx|jks|keystore|kdbx|keychain(?:-db)?|mobileprovision)(?=$|[\s"'`;&|<>()])/i.test(value)) return true
  if (/(?:^|[/\s"'`=(:;,<>])id_(?:rsa|dsa|ecdsa|ed25519)\.pub(?=$|[\s"'`;&|<>()])/i.test(value)) return false
  return /(?:^|\/)(?:\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.docker|keychains)(?:\/|$)/i.test(value)
}

export function resolveAuthorizedPath(input: string, workspace: string, roots: string[], forWrite = false): string {
  if (!input || input.includes('\0')) throw new Error('文件路径无效')
  const candidate = path.resolve(workspace, input)
  // 敏感资源硬拒绝（完全访问模式也不能绕过），与 macOS 端保持一致。
  if (isSensitivePath(candidate)) throw new Error('密钥、证书和凭证类敏感资源默认禁止访问')
  const allowedRoots = [...new Set([workspace, ...roots])].map((root) => path.resolve(root))

  // 统一用 realpath 规范化后再判断归属，避免 macOS /var→/private/var 这类符号链接
  // 让候选路径与授权根前缀形态不一致而误判越界（与 macOS 端 normalizePath/insideRoot 语义对齐）。
  let existing = candidate
  if (!fs.existsSync(existing)) {
    existing = path.dirname(existing)
    while (!fs.existsSync(existing) && existing !== path.dirname(existing)) existing = path.dirname(existing)
  }
  const realExisting = fs.realpathSync(existing)
  const realCandidate = fs.existsSync(candidate) ? fs.realpathSync(candidate) : path.join(realExisting, path.relative(existing, candidate))
  const realRoots = allowedRoots.filter((root) => fs.existsSync(root)).map((root) => fs.realpathSync(root))
  if (!realRoots.some((root) => insideRoot(realCandidate, root))) throw new Error('路径超出已授权工作区或符号链接指向未授权目录')
  if (!forWrite && !fs.existsSync(candidate)) throw new Error('文件或目录不存在')
  return candidate
}

// 凭证键名识别（声明式）：
// - 左侧用负向后顾 (?<![A-Za-z0-9_]) 锚定键名起点，避免把 CLIENT_SECRET 中的
//   SECRET、my_token 中的 token 当作独立键名截断匹配（旧实现无左边界且替换组
//   为非捕获组，会产出 `CLIENT_$1=[REDACTED]` 这类残缺/误判结果）。
// - 显式纳入 client_secret/access_token/refresh_token 等复合凭证名。
// - 捕获组保留完整键名，替换后形如 `CLIENT_SECRET=[REDACTED]`。
const sensitiveKeyValuePattern = /(?<![A-Za-z0-9_])([A-Za-z0-9_-]*(?:api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|client[_-]?secret|token|password|secret))\s*[:=]\s*["']?[^\s,"']+/gi
// 结构化对象的键名脱敏：仅命中完整的凭证键，避免误伤 maxTokens、tokenCount 等
// 与凭证无关、仅包含 token 子串的统计/计量字段。
const sensitiveKeyNamePattern = /^(?:[A-Za-z0-9_-]*(?:api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|client[_-]?secret|token|password|secret))$/i

export function redactSensitive(value: unknown): unknown {
  if (typeof value === 'string') {
    return value
      .replace(sensitiveKeyValuePattern, '$1=[REDACTED]')
      .replace(/\b(?:sk|ak|rk)_[A-Za-z0-9_-]{12,}\b/g, '[REDACTED]')
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[EMAIL]')
  }
  if (Array.isArray(value)) return value.map(redactSensitive)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => {
      if (sensitiveKeyNamePattern.test(key)) return [key, '[REDACTED]']
      return [key, redactSensitive(item)]
    }))
  }
  return value
}
