/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

/**
 * 平台抽象层（Platform Abstraction Layer）。
 *
 * 桌面端的少量能力依赖操作系统原生机制（命令沙箱、本机 OCR、图像转码、遗留文档转换）。
 * 本模块把这些差异收敛到统一接口，业务代码（tools/local.ts、agent/attachment-content.ts、
 * tools/extract.ts）只依赖接口，由 `index.ts` 按 process.platform 选择实现：
 *   - darwin ：原有 Seatbelt / Vision / sips / textutil 行为，保持逐字节不变；
 *   - win32  ：Job Object 资源约束 + 白名单校验、Windows.Media.Ocr、纯 JS 转码、纯 JS 文档解析；
 *   - 其余   ：Linux 走与 mac 接近的受限执行（无内核沙箱时降级）。
 */

/** 受限命令执行的入参，跨平台统一描述。 */
export interface SandboxExecOptions {
  /** 可执行文件绝对路径或 PATH 内命令名。 */
  executable: string
  /** 逐个传递的参数，绝不经过 shell 拼接（Windows 同样以参数数组启动）。 */
  args: string[]
  /** 工作目录，必须落在授权工作区内。 */
  cwd: string
  /** 允许写入的目录（工作区、临时目录、依赖目录等）。 */
  writableRoots: string[]
  /** 只读系统/资源目录。 */
  readonlyRoots: string[]
  /** 是否允许联网。 */
  allowNetwork: boolean
  /** 注入的环境变量。 */
  env: NodeJS.ProcessEnv
  /** 超时毫秒。 */
  timeout: number
  /** 输出缓冲上限字节。 */
  maxBuffer: number
  /** 取消信号。 */
  signal?: AbortSignal
}

export interface SandboxExecResult {
  stdout: string
  stderr: string
  /** 子进程退出码；被信号终止时为 null。 */
  code: number | null
  /** 终止信号（若有）。 */
  signal?: string
}

/** 本机 OCR 入参。 */
export interface OcrOptions {
  /** 图片或 PDF 的绝对路径。 */
  target: string
  /** PDF 页码（从 1 开始）；图片忽略。 */
  pages: number[]
  workspace: string
  signal?: AbortSignal
}

/**
 * 各操作系统需要提供的原生能力集合。
 * 所有方法都必须在能力缺失时抛出带中文用户指引的 Error，而不是静默失败。
 */
export interface PlatformAdapter {
  /** 当前平台标识。 */
  readonly platform: NodeJS.Platform
  /** 该平台是否提供内核级（或等效）命令隔离。 */
  readonly hasCommandSandbox: boolean

  /** 在受限环境中执行命令，统一返回结构化结果（不抛非零退出码，由调用方拼提示）。 */
  execSandboxed(options: SandboxExecOptions): Promise<SandboxExecResult>

  /** 本机离线 OCR；返回与 mac vision-ocr 相同形状的 JSON 文本（{text} 或 {pages:[{text}]}）。 */
  runOcr(options: OcrOptions): Promise<string>

  /**
   * 把任意受支持图片转码为基线 JPEG 并做最长边约束，返回 JPEG Buffer。
   * 用于多模态模型的视觉输入，替代 mac 的 sips。
   */
  transcodeToJpeg(inputPath: string, maxEdge: number, quality: number): Promise<Buffer>

  /** 转换遗留文档（doc/rtf/odt 等）为纯文本；不支持的格式抛错并提示另存 docx。 */
  convertLegacyDocument(target: string): Promise<string>

  /** 该平台默认的可执行命令搜索路径（不继承宿主 PATH，避免版本管理器污染）。 */
  trustedSearchPath(): string[]
}
