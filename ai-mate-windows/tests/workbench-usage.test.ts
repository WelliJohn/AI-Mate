import { describe, expect, it } from 'vitest'
import { conversationCreditLabel } from '../src/renderer/conversation-usage'
import type { MessageUsage } from '../src/shared/types'

function usage(patch: Partial<MessageUsage> = {}): MessageUsage {
  return {
    requestCount: 1, usageRequestCount: 1, meteredRequestCount: 1,
    estimatedTokenRequests: 0, promptTokens: 100, completionTokens: 20,
    totalTokens: 120, creditCost: 0, quotedCreditCost: 0, ...patch,
  }
}

describe('conversation credit presentation', () => {
  it('shows a legitimate free call as zero credits', () => {
    expect(conversationCreditLabel(usage())).toBe('消耗积分:0积分')
  })

  it('formats large totals and marks partial metering explicitly', () => {
    expect(conversationCreditLabel(usage({ requestCount: 3, meteredRequestCount: 2, creditCost: 12345 }))).toBe('已记录消耗积分:12,345积分')
  })

  it('does not describe an unmetered provider response as free', () => {
    expect(conversationCreditLabel(usage({ meteredRequestCount: 0, creditCost: undefined }))).toBe('本次未返回积分结算')
  })
})
