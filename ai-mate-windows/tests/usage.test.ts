import { describe, expect, it } from 'vitest'
import { RunUsageCollector } from '../src/main/agent/usage'

describe('conversation usage aggregation', () => {
  it('sums successful requests once and distinguishes missing settlement metadata', () => {
    const usage = new RunUsageCollector()
    usage.add({ promptTokens: 100, completionTokens: 20, totalTokens: 120, creditCost: 0, quotedCreditCost: 0, usageSource: 'reported' })
    usage.add({ promptTokens: 200, completionTokens: 50, totalTokens: 250, creditCost: 27, quotedCreditCost: 40, costCapped: true, usageSource: 'estimated' })
    usage.add(undefined)
    expect(usage.summary()).toEqual({
      requestCount: 3,
      usageRequestCount: 2,
      meteredRequestCount: 2,
      estimatedTokenRequests: 1,
      promptTokens: 300,
      completionTokens: 70,
      totalTokens: 370,
      creditCost: 27,
      quotedCreditCost: 40,
      costCapped: true,
    })
  })

  it('does not turn an unmetered provider response into a free AI Mate call', () => {
    const usage = new RunUsageCollector()
    usage.add({ promptTokens: 10, completionTokens: 5, totalTokens: 15 })
    expect(usage.summary()).toMatchObject({ requestCount: 1, usageRequestCount: 1, meteredRequestCount: 0, totalTokens: 15, creditCost: undefined })
    expect(new RunUsageCollector().summary()).toBeUndefined()
  })
})
