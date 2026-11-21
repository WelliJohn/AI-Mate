import { randomUUID } from 'node:crypto'
import type { AgentId, Message } from '../../shared/types'
import type { ModelStreamEvent } from './model'

export class StreamingMessage {
  private message: Message
  private timer?: NodeJS.Timeout
  finished = false

  constructor(sessionId: string, role: 'assistant' | 'agent', agentId: AgentId | undefined, private emit: (message: Message) => void) {
    this.message = { id: randomUUID(), sessionId, role, agentId, content: '', reasoning: '', createdAt: Date.now(), status: 'streaming' }
  }

  private queueEmit(): void {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.emit(structuredClone(this.message))
    }, 40)
  }

  private archiveContent(separateNextRound = false): void {
    const content = this.message.content.trim()
    const reasoning = this.message.reasoning?.trim()
    if (content) this.message.reasoning = [reasoning, content].filter(Boolean).join('\n\n')
    else if (reasoning) this.message.reasoning = reasoning
    this.message.content = ''
    if (separateNextRound && this.message.reasoning) this.message.reasoning += '\n\n'
  }

  readonly onStream = (event: ModelStreamEvent): void => {
    if (event.type === 'start') {
      this.archiveContent(true)
      this.queueEmit()
      return
    }
    if (event.type === 'round_end') {
      if (event.hasToolCalls) {
        this.archiveContent()
        this.queueEmit()
      }
      return
    }
    if (event.type === 'content') this.message.content += event.delta
    else this.message.reasoning = `${this.message.reasoning || ''}${event.delta}`
    this.queueEmit()
  }

  complete(fallback: string, status: Message['status'] = 'completed'): Message {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    if (!this.message.content.trim()) this.message.content = fallback
    this.message.status = status
    this.message.createdAt = Date.now()
    this.finished = true
    if (this.message.reasoning?.trim()) this.message.reasoning = this.message.reasoning.trim()
    else delete this.message.reasoning
    return structuredClone(this.message)
  }
}
