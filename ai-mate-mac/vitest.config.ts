import { fileURLToPath } from 'node:url'
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)),
      '@': fileURLToPath(new URL('./src/renderer', import.meta.url)),
    },
  },
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    // tests/offline 下用 node:test 编写，仅供 Node 原生 runner（node --test，见 scripts/self-check.sh）
    // 运行；vitest 无法识别其套件，需排除以免误报 “No test suite found”。
    exclude: [...configDefaults.exclude, 'tests/offline/**'],
    environment: 'node',
    testTimeout: 20000,
  },
})
