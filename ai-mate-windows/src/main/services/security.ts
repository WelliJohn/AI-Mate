import fs from 'node:fs'
import path from 'node:path'

export function insideRoot(candidate: string, root: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(candidate))
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

export function resolveAuthorizedPath(input: string, workspace: string, roots: string[], forWrite = false): string {
  if (!input || input.includes('\0')) throw new Error('文件路径无效')
  const candidate = path.resolve(workspace, input)
  const allowedRoots = [...new Set([workspace, ...roots])].map((root) => path.resolve(root))
  if (!allowedRoots.some((root) => insideRoot(candidate, root))) throw new Error('路径超出已授权工作区')

  let existing = candidate
  if (!fs.existsSync(existing)) {
    existing = path.dirname(existing)
    while (!fs.existsSync(existing) && existing !== path.dirname(existing)) existing = path.dirname(existing)
  }
  const realExisting = fs.realpathSync(existing)
  const realCandidate = fs.existsSync(candidate) ? fs.realpathSync(candidate) : path.join(realExisting, path.relative(existing, candidate))
  const realRoots = allowedRoots.filter((root) => fs.existsSync(root)).map((root) => fs.realpathSync(root))
  if (!realRoots.some((root) => insideRoot(realCandidate, root))) throw new Error('路径不能通过符号链接离开工作区')
  if (!forWrite && !fs.existsSync(candidate)) throw new Error('文件或目录不存在')
  return candidate
}

export function redactSensitive(value: unknown): unknown {
  if (typeof value === 'string') {
    return value
      .replace(/(?:api[_-]?key|authorization|token|password|secret)\s*[:=]\s*["']?[^\s,"']+/gi, '$1=[REDACTED]')
      .replace(/\b(?:sk|ak|rk)_[A-Za-z0-9_-]{12,}\b/g, '[REDACTED]')
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[EMAIL]')
  }
  if (Array.isArray(value)) return value.map(redactSensitive)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => {
      if (/key|token|password|secret|authorization|env/i.test(key)) return [key, '[REDACTED]']
      return [key, redactSensitive(item)]
    }))
  }
  return value
}
