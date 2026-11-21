/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { MessageUsage } from '@shared/types'

export function conversationCreditLabel(usage: MessageUsage): string {
  if (usage.creditCost === undefined) return '本次未返回积分结算'
  return `${usage.meteredRequestCount < usage.requestCount ? '已记录消耗积分' : '消耗积分'}:${usage.creditCost.toLocaleString('zh-CN')}积分`
}
