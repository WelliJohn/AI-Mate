/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

const CJK_PATTERN = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/g

/**
 * 粗估 token 数，只用于历史裁剪的预算判断，不追求与厂商 tokenizer 完全一致：
 * 中日韩与全角字符按 1 字 1 token，其余 ASCII 按 4 字符 1 token。
 * 刻意偏向高估，避免预算打满后仍被上游截断。
 */
export function estimateTokens(text: string): number {
  if (!text) return 0
  const cjk = text.match(CJK_PATTERN)?.length ?? 0
  const rest = text.length - cjk
  return cjk + Math.ceil(rest / 4)
}

/**
 * 按「条数上限 + token 预算」双重约束裁剪历史，从最旧的开始丢弃。
 *
 * - 顺序保持原样，不会把较早的用户消息排到较新的助手回答之后；
 * - 单条消息自身超预算时仍保留，因为那通常是用户本轮的长粘贴，
 *   丢掉它等于把当前问题删除；
 * - 结果至少为空数组，不会返回 undefined。
 */
export function trimHistory<T extends { content: string }>(messages: T[], limit: number, tokenBudget: number): T[] {
  if (messages.length === 0) return []
  const maxCount = Math.max(1, Math.floor(limit))
  const byCount = messages.slice(-maxCount)
  if (tokenBudget <= 0) return [byCount[byCount.length - 1]]

  let used = 0
  let start = byCount.length
  for (let index = byCount.length - 1; index >= 0; index -= 1) {
    const cost = estimateTokens(typeof byCount[index].content === 'string' ? (byCount[index].content as string) : '')
    // 至少保留最后一条，即使它单独就超出预算。
    if (used + cost > tokenBudget && start < byCount.length) break
    used += cost
    start = index
  }
  return byCount.slice(start)
}
