/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { randomUUID } from 'node:crypto'
import type { AgentId, Message } from '../../shared/types'
import type { ModelStreamEvent } from './model'

/**
 * 一条流式消息在当前模型轮次中的阶段。
 * - tool：模型仍在调用工具推进任务（第一轮默认按此处理），content 属于过程叙述，
 *   渲染层折叠进 TaskSteps 执行步骤，不在主回答区展示
 * - answer：模型可能正在生成最终答复，content 先留在缓冲区；只有 round_end 确认本轮
 *   没有工具调用后才提交到主回答区，避免“先输出再清空”
 */
export type StreamPhase = 'tool' | 'answer'

/** 完整性校核阶段对流式答案的控制：先保持、再按结果定稿或归档 */
export interface AnswerHoldControl {
  holdAnswer: () => void
  commitHeldAnswer: () => void
  archiveHeldAnswer: () => void
}

const ANSWER_REPLAY_INTERVAL_MS = 24
const MAX_ANSWER_REPLAY_STEPS = 60

export class StreamingMessage {
  private message: Message
  private timer?: NodeJS.Timeout
  /** 尚未确认是否为最终答案的文字，只在主回答区外缓冲 */
  private pendingContent = ''
  /** 当前轮次是否已经通过 round_end(hasToolCalls=false) 或校核定稿确认 */
  private committed = false
  /** 当前模型轮次序号，从 1 开始 */
  private round = 0
  /** 当前轮次阶段；第一轮保守按工具阶段，后续轮次先按待确认答案处理 */
  private phase: StreamPhase = 'tool'
  /** 下一轮 answer 内容先压入思考区、不提交到主回答区，用于完整性校核前的初步答案 */
  private holdNextAnswer = false
  finished = false

  constructor(sessionId: string, role: 'assistant' | 'agent', agentId: AgentId | undefined, private emit: (message: Message) => void) {
    this.message = { id: randomUUID(), sessionId, role, agentId, content: '', reasoning: '', createdAt: Date.now(), status: 'streaming', streamPhase: 'tool' }
  }

  private queueEmit(): void {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.message.streamPhase = this.phase
      this.emit(structuredClone(this.message))
    }, 40)
  }

  /** 只确认答案资格；complete 时再把缓冲连续流式播放到主回答区 */
  private confirmAnswer(): void {
    if (!this.pendingContent && this.message.content) {
      this.pendingContent = this.message.content
      this.message.content = ''
    }
    this.committed = true
    this.phase = 'answer'
    this.queueEmit()
  }

  private async replayConfirmedAnswer(): Promise<void> {
    const characters = Array.from(this.pendingContent)
    this.pendingContent = ''
    const chunkSize = Math.max(4, Math.ceil(characters.length / MAX_ANSWER_REPLAY_STEPS))
    for (let index = 0; index < characters.length; index += chunkSize) {
      this.message.content += characters.slice(index, index + chunkSize).join('')
      this.queueEmit()
      if (index + chunkSize < characters.length) await new Promise((resolve) => setTimeout(resolve, ANSWER_REPLAY_INTERVAL_MS))
    }
  }

  /** 把主回答区内容与待确认缓冲一起归档到思考过程，并清空主内容区 */
  private archiveContent(separateNextRound = false): void {
    const pending = this.pendingContent.trim()
    this.pendingContent = ''
    this.committed = false
    const visible = this.message.content.trim()
    const reasoning = this.message.reasoning?.trim()
    const pieces = [reasoning, visible, pending].filter(Boolean)
    if (pieces.length) this.message.reasoning = pieces.join('\n\n')
    else if (reasoning) this.message.reasoning = reasoning
    this.message.content = ''
    if (separateNextRound && this.message.reasoning) this.message.reasoning += '\n\n'
  }

  /**
   * 下一轮即使进入 answer 阶段，也把内容静默归档到思考区，不提交到主回答区。
   * 用于完整性校核：校核模型可能先产出一版初步答案，确认还要补检索时这版不应闪现。
   */
  holdAnswer(): void {
    this.holdNextAnswer = true
  }

  /** 校核轮未再调工具、直接产出最终答案：把保持期缓冲提升为正式答案上屏 */
  commitHeldAnswer(): void {
    this.holdNextAnswer = false
    this.confirmAnswer()
  }

  /** 确认还要继续补检索：把缓冲中的初步答案归档到思考区，主回答区保持干净 */
  archiveHeldAnswer(): void {
    this.holdNextAnswer = false
    this.archiveContent()
    this.phase = 'tool'
    this.queueEmit()
  }

  readonly onStream = (event: ModelStreamEvent): void => {
    if (event.type === 'start') {
      this.round += 1
      // 归档上一轮残留；第一轮按工具阶段，后续轮次的答案等待 round_end 确认
      this.archiveContent(true)
      this.phase = this.round === 1 ? 'tool' : 'answer'
      this.queueEmit()
      return
    }
    if (event.type === 'tool_calls_start') {
      // 无论文字已缓冲多久，只要本轮调用工具，就直接归档，从未在主回答区出现
      if (this.phase !== 'tool') {
        this.archiveContent()
        this.phase = 'tool'
      }
      this.holdNextAnswer = false
      this.queueEmit()
      return
    }
    if (event.type === 'round_end') {
      if (event.hasToolCalls) {
        // 工具轮（含校核后补检索）：内容整体归入思考区，主回答区保持干净
        this.archiveContent()
        this.phase = 'tool'
        this.holdNextAnswer = false
        this.queueEmit()
      } else if (this.holdNextAnswer) {
        // 校核轮且未再调工具：继续等待执行器判定定稿或补检索，不提前上屏
        this.queueEmit()
      } else {
        // 明确本轮无工具调用后确认答案资格，complete 时连续流式播放
        this.confirmAnswer()
      }
      return
    }
    if (event.type === 'content') {
      if (this.holdNextAnswer || (this.phase === 'answer' && !this.committed)) {
        // 答案未经轮末确认前只缓冲，不使用时间窗口乐观上屏
        this.pendingContent += event.delta
      } else {
        this.message.content += event.delta
      }
    } else {
      this.message.reasoning = `${this.message.reasoning || ''}${event.delta}`
    }
    this.queueEmit()
  }

  async complete(fallback: string, status: Message['status'] = 'completed'): Promise<Message> {
    if (status === 'completed' && this.committed && this.message.role === 'assistant') await this.replayConfirmedAnswer()
    return this.completeImmediately(fallback, status)
  }

  completeImmediately(fallback: string, status: Message['status'] = 'completed'): Message {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    if (this.committed && this.pendingContent) {
      this.message.content += this.pendingContent
      this.pendingContent = ''
    }
    // 异常中断、无 round_end 或校核保持期：残留文字收进思考过程，最终结果由 fallback 决定
    if (this.holdNextAnswer || this.phase !== 'answer' || !this.committed) this.archiveContent()
    this.holdNextAnswer = false
    if (!this.message.content.trim()) this.message.content = fallback
    this.message.status = status
    this.message.createdAt = Date.now()
    this.finished = true
    delete this.message.streamPhase
    if (this.message.reasoning?.trim()) this.message.reasoning = this.message.reasoning.trim()
    else delete this.message.reasoning
    return structuredClone(this.message)
  }
}
