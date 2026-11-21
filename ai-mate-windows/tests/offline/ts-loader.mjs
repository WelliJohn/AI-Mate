/**
 * 离线引擎独立测试用 ESM resolve loader。
 *
 * 工程源码使用无扩展名的 ESM import（供 Vite/tsc 解析），而 Node 直接运行 TS 需要显式扩展名。
 * 该 loader 仅用于 `node --test` 直跑 src/main/offline 下的纯逻辑模块，不参与应用构建。
 */
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && !/\.[a-zA-Z0-9]+$/.test(specifier)) {
    for (const ext of ['.ts', '.js']) {
      const candidate = new URL(specifier + ext, context.parentURL)
      if (existsSync(fileURLToPath(candidate))) {
        return nextResolve(specifier + ext, context)
      }
    }
  }
  return nextResolve(specifier, context)
}
