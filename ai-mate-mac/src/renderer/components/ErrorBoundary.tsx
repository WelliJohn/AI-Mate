/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Check, CircleAlert, Copy, RotateCw, Sparkles } from 'lucide-react'

interface Props { children: ReactNode }
interface State { error: Error | null; copied: boolean }

/**
 * 渲染层兜底。界面异常时不再显示白屏，而是给出可操作的恢复路径，
 * 并允许用户一键复制诊断信息（不含会话内容与密钥）反馈问题。
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, copied: false }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[AI Mate] 渲染层异常', error, info.componentStack)
  }

  private reload = () => window.location.reload()

  private copyDetail = async () => {
    const { error } = this.state
    if (!error) return
    const text = [
      `AI Mate 渲染层异常`,
      `时间：${new Date().toISOString()}`,
      `消息：${error.message}`,
      error.stack || '',
    ].join('\n')
    try {
      await navigator.clipboard.writeText(text)
      this.setState({ copied: true })
      window.setTimeout(() => this.setState({ copied: false }), 1800)
    } catch {
      this.setState({ copied: false })
    }
  }

  render() {
    const { error, copied } = this.state
    if (!error) return this.props.children
    return <div className="crash-screen" role="alert">
      <div className="crash-card">
        <div className="crash-brand"><span className="brand-mark"><Sparkles size={20} /></span><strong>AI <span>Mate</span></strong></div>
        <span className="crash-icon"><CircleAlert size={28} /></span>
        <h1>界面遇到了一点问题</h1>
        <p>你的会话和文件仍安全保存在本机。重新加载通常可以恢复；若反复出现，请复制诊断信息反馈给我们。</p>
        <div className="crash-actions">
          <button className="primary-button" onClick={this.reload}><RotateCw size={16} />重新加载界面</button>
          <button className="secondary-button" onClick={() => void this.copyDetail()}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? '已复制' : '复制诊断信息'}</button>
        </div>
        <details className="crash-detail"><summary>查看错误详情</summary><pre>{error.stack || error.message}</pre></details>
      </div>
    </div>
  }
}
