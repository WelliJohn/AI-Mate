/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { MessageUsage } from '../../shared/types'
import type { ModelUsageHandler } from './model'

/** Collects each settled HTTP request once, including retries and concurrent team members. */
export class RunUsageCollector {
  private requests = 0
  private tokenResponses = 0
  private meteredResponses = 0
  private estimatedTokens = 0
  private promptTokens = 0
  private completionTokens = 0
  private totalTokens = 0
  private creditCost = 0
  private quotedCreditCost = 0
  private hasQuotedCost = false
  private capped = false

  readonly add: ModelUsageHandler = (usage) => {
    this.requests += 1
    if (!usage) return
    if (usage.promptTokens !== undefined || usage.completionTokens !== undefined || usage.totalTokens !== undefined) {
      this.tokenResponses += 1
      this.promptTokens += usage.promptTokens || 0
      this.completionTokens += usage.completionTokens || 0
      this.totalTokens += usage.totalTokens ?? (usage.promptTokens || 0) + (usage.completionTokens || 0)
      if (usage.usageSource === 'estimated') this.estimatedTokens += 1
    }
    if (usage.creditCost !== undefined) {
      this.meteredResponses += 1
      this.creditCost += usage.creditCost
    }
    if (usage.quotedCreditCost !== undefined) {
      this.quotedCreditCost += usage.quotedCreditCost
      this.hasQuotedCost = true
    }
    if (usage.costCapped) this.capped = true
  }

  summary(): MessageUsage | undefined {
    if (!this.requests) return undefined
    return {
      requestCount: this.requests,
      usageRequestCount: this.tokenResponses,
      meteredRequestCount: this.meteredResponses,
      estimatedTokenRequests: this.estimatedTokens,
      promptTokens: this.promptTokens,
      completionTokens: this.completionTokens,
      totalTokens: this.totalTokens,
      creditCost: this.meteredResponses ? this.creditCost : undefined,
      quotedCreditCost: this.hasQuotedCost ? this.quotedCreditCost : undefined,
      costCapped: this.capped || undefined,
    }
  }
}
