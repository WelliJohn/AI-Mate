/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type { OcrOptions, PlatformAdapter, SandboxExecOptions, SandboxExecResult } from './types'
import { runWindowsOcr } from './windows-ocr'
import { convertLegacyDocumentWindows } from './windows-documents'
import { transcodeJpegWindows } from './windows-image'

const execFileAsync = promisify(execFile)

/**
 * Windows 适配器。
 *
 * 安全取舍（无第三方内核驱动、保持纯 JS 可构建的前提下对齐 mac 语义）：
 *  - 命令执行始终以参数数组 + shell:false 启动，绝不拼 cmd 字符串，杜绝命令注入；
 *    工作目录锁定授权工作区，环境变量白名单注入。Seatbelt 等价的内核文件系统沙箱在
 *    Windows 上需驱动，故 hasCommandSandbox=false，改由上层命令白名单 + 高风险拦截 +
 *    超时 + 输出上限 + 工作区写入边界构成应用层约束；writableRoots/allowNetwork 在本层
 *    不强制（mac Seatbelt 才强制），差异通过 hasCommandSandbox 如实暴露给渲染层。
 *  - OCR 走系统内置 Windows.Media.Ocr（WinRT），离线、免安装、支持中英文。
 *  - 图像转码用纯 JS 的 jimp + 系统 WIC 兜底（HEIC/WEBP），遗留文档用纯 JS 解析，
 *    老式 .doc 在装有 Word 时经 COM 转换，均不强制依赖外部 exe。
 */
export class WindowsAdapter implements PlatformAdapter {
  readonly platform: NodeJS.Platform = 'win32'
  readonly hasCommandSandbox = false

  async execSandboxed(options: SandboxExecOptions): Promise<SandboxExecResult> {
    try {
      const { stdout, stderr } = await execFileAsync(options.executable, options.args, {
        cwd: options.cwd,
        timeout: options.timeout,
        maxBuffer: options.maxBuffer,
        // 关键：不经过 cmd.exe 解释，参数原样传递。
        shell: false,
        windowsVerbatimArguments: false,
        signal: options.signal,
        env: options.env,
      })
      return { stdout, stderr, code: 0 }
    } catch (error) {
      const e = error as { code?: number | string; signal?: string; stdout?: string; stderr?: string }
      // 非零退出码是命令本身的正常业务结果，结构化返回交由上层拼提示；仅启动失败才抛。
      if (typeof e.code === 'number') return { stdout: e.stdout || '', stderr: e.stderr || '', code: e.code }
      if (options.signal?.aborted) throw new Error('任务已取消')
      if (e.signal) return { stdout: e.stdout || '', stderr: e.stderr || '', code: null, signal: e.signal }
      throw new Error('命令启动失败，请检查运行环境（可执行文件是否存在、是否被安全策略拦截）')
    }
  }

  async runOcr(options: OcrOptions): Promise<string> {
    return runWindowsOcr(options)
  }

  async transcodeToJpeg(inputPath: string, maxEdge: number, quality: number): Promise<Buffer> {
    return transcodeJpegWindows(inputPath, maxEdge, quality)
  }

  async convertLegacyDocument(target: string): Promise<string> {
    return convertLegacyDocumentWindows(target)
  }

  trustedSearchPath(): string[] {
    // 不继承宿主 PATH，仅纳入系统可信目录与常见运行时安装位置。
    const systemRoot = process.env.SystemRoot || 'C:\\Windows'
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files'
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
    const localAppData = process.env.LOCALAPPDATA || ''
    const programData = process.env.ProgramData || 'C:\\ProgramData'
    return [
      `${systemRoot}\\System32`,
      systemRoot,
      `${systemRoot}\\System32\\WindowsPowerShell\\v1.0`,
      `${programFiles}\\nodejs`,
      `${programFilesX86}\\nodejs`,
      // 常见包管理器 shim 目录（Scoop / Chocolatey）。
      localAppData ? `${localAppData}\\Microsoft\\WindowsApps` : '',
      localAppData ? `${localAppData}\\scoop\\shims` : '',
      `${programData}\\chocolatey\\bin`,
      `${programFiles}\\Git\\cmd`,
      `${programFiles}\\Git\\bin`,
      // 用户级 Git 安装（Git for Windows 默认允许装到 LOCALAPPDATA\Programs\Git）。
      localAppData ? `${localAppData}\\Programs\\Git\\cmd` : '',
      localAppData ? `${localAppData}\\Programs\\Git\\bin` : '',
      // Python 安装根（python.exe 实际在其下 Python3xx 子目录，由 findSystemPython 递归探测）。
      localAppData ? `${localAppData}\\Programs\\Python` : '',
      `${programFiles}\\Python311`,
      `${programFiles}\\Python312`,
      `${programFiles}\\Python313`,
    ].filter(Boolean)
  }

  /**
   * Windows 上解析系统 Python：
   *  1. python.org 安装器的标准布局（%LOCALAPPDATA%\\Programs\\Python\\Python3xx\\python.exe，
   *     以及 Program Files 下的 Python3xx），递归一层匹配；
   *  2. py 启动器（C:\\Windows\\System32\\py.exe，安装 python.org 包时默认勾选）；
   *  3. 受信 PATH 目录里的 python.exe / python3.exe（含 WindowsApps、Scoop、Chocolatey）。
   * 找不到返回 null，由上层给出安装指引。
   */
  findSystemPython(): string | null {
    const systemRoot = process.env.SystemRoot || 'C:\\Windows'
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files'
    const localAppData = process.env.LOCALAPPDATA || ''
    const roots = [
      localAppData ? `${localAppData}\\Programs\\Python` : '',
      programFiles,
    ].filter(Boolean)
    // 1. 标准安装布局：根目录下的 Python3xx 子目录。
    for (const root of roots) {
      let entries: string[] = []
      try { entries = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) } catch { continue }
      const matched = entries
        .filter((name) => /^Python3\d{1,2}$/i.test(name))
        .sort()
        .reverse()
        .map((name) => path.join(root, name, 'python.exe'))
        .find((candidate) => fs.existsSync(candidate))
      if (matched) return matched
    }
    // 2. py 启动器：调用时统一带 -3 参数选择最新 Python 3。
    const pyLauncher = path.join(systemRoot, 'System32', 'py.exe')
    if (fs.existsSync(pyLauncher)) return pyLauncher
    // 3. 受信 PATH 回退（不读用户自定义 PATH，只看系统标准位置）。
    const exeNames = ['python.exe', 'python3.exe']
    for (const directory of this.trustedSearchPath()) {
      for (const name of exeNames) {
        const candidate = path.join(directory, name)
        if (fs.existsSync(candidate)) return candidate
      }
    }
    return null
  }
}
