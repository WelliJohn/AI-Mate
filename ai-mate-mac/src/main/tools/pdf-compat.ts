/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { createRequire } from 'node:module'
import path from 'node:path'

interface MatrixLike {
  a: number
  b: number
  c: number
  d: number
  e: number
  f: number
}

/**
 * 最小 DOMMatrix 实现。
 *
 * pdfjs 在模块顶层执行 `new DOMMatrix()`；文本提取（getText）本身不需要 canvas
 * 渲染，所以当 @napi-rs/canvas 的平台二进制缺失时，用纯 JS 矩阵兜底即可，
 * 避免主进程在加载 pdf-parse 阶段因 `DOMMatrix is not defined` 直接崩溃。
 */
class PdfDomMatrix implements MatrixLike {
  a = 1
  b = 0
  c = 0
  d = 1
  e = 0
  f = 0

  constructor(init?: number[] | Partial<MatrixLike>) {
    if (!init) return
    if (Array.isArray(init)) {
      if (init.length === 6) {
        const [a, b, c, d, e, f] = init
        Object.assign(this, { a, b, c, d, e, f })
      } else if (init.length === 16) {
        // 4x4 矩阵按列主序，只取 2D 需要的分量。
        Object.assign(this, { a: init[0], b: init[1], c: init[4], d: init[5], e: init[12], f: init[13] })
      }
      return
    }
    this.a = init.a ?? 1
    this.b = init.b ?? 0
    this.c = init.c ?? 0
    this.d = init.d ?? 1
    this.e = init.e ?? 0
    this.f = init.f ?? 0
  }

  get isIdentity(): boolean {
    return this.a === 1 && this.b === 0 && this.c === 0 && this.d === 1 && this.e === 0 && this.f === 0
  }

  multiply(other: MatrixLike): PdfDomMatrix {
    return new PdfDomMatrix([
      this.a * other.a + this.c * other.b,
      this.b * other.a + this.d * other.b,
      this.a * other.c + this.c * other.d,
      this.b * other.c + this.d * other.d,
      this.a * other.e + this.c * other.f + this.e,
      this.b * other.e + this.d * other.f + this.f,
    ])
  }

  multiplySelf(other: MatrixLike): this {
    return this.copyFrom(this.multiply(other))
  }

  preMultiplySelf(other: MatrixLike): this {
    return this.copyFrom(new PdfDomMatrix(other).multiply(this))
  }

  translate(tx = 0, ty = 0): PdfDomMatrix {
    return this.multiply(new PdfDomMatrix([1, 0, 0, 1, tx, ty]))
  }

  translateSelf(tx = 0, ty = 0): this {
    return this.copyFrom(this.translate(tx, ty))
  }

  scale(sx = 1, sy = sx): PdfDomMatrix {
    return this.multiply(new PdfDomMatrix([sx, 0, 0, sy, 0, 0]))
  }

  scaleSelf(sx = 1, sy = sx): this {
    return this.copyFrom(this.scale(sx, sy))
  }

  invertSelf(): this {
    const { a, b, c, d, e, f } = this
    const determinant = a * d - b * c
    if (!determinant) {
      Object.assign(this, { a: NaN, b: NaN, c: NaN, d: NaN, e: NaN, f: NaN })
      return this
    }
    const inverse = 1 / determinant
    Object.assign(this, {
      a: d * inverse,
      b: -b * inverse,
      c: -c * inverse,
      d: a * inverse,
      e: (c * f - d * e) * inverse,
      f: (b * e - a * f) * inverse,
    })
    return this
  }

  toString(): string {
    return `matrix(${this.a}, ${this.b}, ${this.c}, ${this.d}, ${this.e}, ${this.f})`
  }

  private copyFrom(matrix: MatrixLike): this {
    Object.assign(this, matrix)
    return this
  }
}

function loadNativeCanvas(): { DOMMatrix?: unknown } | null {
  try {
    // 编译产物位于 out/main/tools，向上可解析到应用内 node_modules；
    // 测试环境（ESM）没有 __filename 时退回当前工作目录。
    const from = typeof __filename === 'string' ? __filename : path.join(process.cwd(), 'index.js')
    return createRequire(from)('@napi-rs/canvas') as { DOMMatrix?: unknown }
  } catch {
    return null
  }
}

/**
 * 在加载 pdf-parse 之前调用，补齐 pdfjs 依赖的浏览器全局对象。
 * 优先使用 @napi-rs/canvas 的真实实现，缺失平台二进制时降级为纯 JS 兜底。
 */
export function ensurePdfRuntime(): void {
  const scope = globalThis as typeof globalThis & { DOMMatrix?: typeof DOMMatrix }
  if (scope.DOMMatrix) return

  const canvas = loadNativeCanvas()
  scope.DOMMatrix = (canvas?.DOMMatrix as typeof DOMMatrix | undefined) ?? (PdfDomMatrix as unknown as typeof DOMMatrix)
}
