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
 *   - darwin ：Seatbelt（sandbox-exec）内核沙箱 / Vision OCR / sips / textutil；
 *   - win32 ：无免驱动内核沙箱，以命令白名单 + 高风险拦截 + shell:false 参数化执行 +
 *     工作区写入边界 + 超时/输出上限构成应用层约束；OCR 走 WinRT、转码走 jimp+WIC、
 *     遗留文档走纯 JS 与 Word COM 兜底；
 *   - 其余   ：Linux 走与 Windows 接近的受限执行（无内核沙箱时降级）。
 *
 * 注意：Windows 适配器的 execSandboxed 目前不强制 writableRoots/readonlyRoots/allowNetwork
 * （Seatbelt 等价能力需要内核驱动或 AppContainer 改造），这些参数在 mac 上完全生效，
 * 在 Windows 上由上层 runtime-permissions 的工作区边界与命令白名单兜底；hasCommandSandbox
 * 如实暴露该差异，渲染层据此展示不同的安全说明。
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

  /**
   * 解析系统 Python 可执行文件；找不到返回 null（由上层给安装指引）。
   * mac/Linux 在可信 PATH 中找 python3；Windows 探测标准安装目录、py 启动器与受信 PATH。
   */
  findSystemPython(): string | null
}
