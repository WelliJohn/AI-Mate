import type { MessageUsage } from '@shared/types'

export function conversationCreditLabel(usage: MessageUsage): string {
  if (usage.creditCost === undefined) return '本次未返回积分结算'
  return `${usage.meteredRequestCount < usage.requestCount ? '已记录消耗积分' : '消耗积分'}:${usage.creditCost.toLocaleString('zh-CN')}积分`
}
