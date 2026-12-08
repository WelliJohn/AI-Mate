/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { describe, expect, it } from 'vitest'
import { DEFAULT_EXECUTION_MODE, EXECUTION_MODES, EXECUTION_MODE_PROFILES, executionProfile, isExecutionMode } from '../src/shared/data'
import { estimateTokens, trimHistory } from '../src/main/agent/history'

describe('达标一致性（三档模式的设定契约）', () => {
  it('三档模式以固定顺序对外暴露，默认仍为快速', () => {
    expect(EXECUTION_MODES).toEqual(['fast', 'thinking', 'max'])
    expect(DEFAULT_EXECUTION_MODE).toBe('fast')
    for (const mode of EXECUTION_MODES) expect(isExecutionMode(mode)).toBe(true)
    expect(isExecutionMode('turbo')).toBe(false)
    expect(isExecutionMode(undefined)).toBe(false)
  })

  it('思考强度严格递增且三档都真实下发', () => {
    expect(EXECUTION_MODE_PROFILES.fast.reasoningEffort).toBe('low')
    expect(EXECUTION_MODE_PROFILES.thinking.reasoningEffort).toBe('medium')
    expect(EXECUTION_MODE_PROFILES.max.reasoningEffort).toBe('high')
    // 均衡档过去不下发 reasoning_effort，会把不同厂商的默认值混进来
    for (const mode of EXECUTION_MODES) expect(EXECUTION_MODE_PROFILES[mode].providerReasoningEffort).toBe(EXECUTION_MODE_PROFILES[mode].reasoningEffort)
  })

  it('上下文预算、超时与并行宽度随档位递增，且不低于下限', () => {
    const { fast, thinking, max } = EXECUTION_MODE_PROFILES
    expect(fast.historyTokenBudget).toBeLessThan(thinking.historyTokenBudget)
    expect(thinking.historyTokenBudget).toBeLessThan(max.historyTokenBudget)
    expect(fast.historyLimit).toBeLessThan(thinking.historyLimit)
    expect(thinking.historyLimit).toBeLessThan(max.historyLimit)
    expect(fast.timeoutMs).toBeLessThan(thinking.timeoutMs)
    expect(thinking.timeoutMs).toBeLessThan(max.timeoutMs)
    for (const mode of EXECUTION_MODES) {
      const profile = EXECUTION_MODE_PROFILES[mode]
      expect(profile.parallelToolCalls).toBeGreaterThanOrEqual(2)
      expect(profile.parallelToolCalls).toBeLessThanOrEqual(12)
      expect(profile.historyTokenBudget).toBeGreaterThanOrEqual(4000)
      expect(profile.emptyRetries).toBeGreaterThanOrEqual(0)
      expect(profile.description.trim().length).toBeGreaterThan(0)
    }
  })

  it('只有需要保质的档位做检索完整性复核，快速档跳过以省往返', () => {
    expect(EXECUTION_MODE_PROFILES.fast.retrievalVerifyThreshold).toBe(0)
    expect(EXECUTION_MODE_PROFILES.thinking.retrievalVerifyThreshold).toBeGreaterThan(0)
    expect(EXECUTION_MODE_PROFILES.max.retrievalVerifyThreshold).toBeGreaterThan(0)
    // 极致档更早触发复核
    expect(EXECUTION_MODE_PROFILES.max.retrievalVerifyThreshold).toBeLessThanOrEqual(EXECUTION_MODE_PROFILES.thinking.retrievalVerifyThreshold)
  })

  it('未知模式回落到快速档，绝不抛错', () => {
    expect(executionProfile(undefined)).toBe(EXECUTION_MODE_PROFILES.fast)
    expect(executionProfile('nope' as never)).toBe(EXECUTION_MODE_PROFILES.fast)
    expect(executionProfile('max')).toBe(EXECUTION_MODE_PROFILES.max)
  })

  it('工具步数上限不再由模式改写，用户设置即硬上限', () => {
    for (const mode of EXECUTION_MODES) expect(EXECUTION_MODE_PROFILES[mode]).not.toHaveProperty('stepLimit')
  })
})

describe('token 估算与历史裁剪', () => {
  it('中文按接近 1 token/字、英文按约 4 字符/token 估算', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('你好世界')).toBe(4)
    expect(estimateTokens('abcdefgh')).toBe(2)
    // 混排：4 个汉字 + 8 个 ASCII = 4 + 2
    expect(estimateTokens('你好世界abcdefgh')).toBe(6)
  })

  it('在预算内保留全部消息且不改变顺序', () => {
    const messages = [
      { role: 'user' as const, content: '第一条' },
      { role: 'assistant' as const, content: '第二条' },
    ]
    expect(trimHistory(messages, 10, 1000)).toEqual(messages)
  })

  it('超出预算时从最旧的消息开始丢弃，并保持时间顺序', () => {
    const messages = Array.from({ length: 6 }, (_, index) => ({ role: (index % 2 ? 'assistant' : 'user') as 'assistant' | 'user', content: '一'.repeat(10) }))
    const kept = trimHistory(messages, 100, 25)
    expect(kept.length).toBe(2)
    expect(kept).toEqual(messages.slice(-2))
  })

  it('同时受条数上限约束，取更严格的一侧', () => {
    const messages = Array.from({ length: 10 }, (_, index) => ({ role: 'user' as const, content: `消息 ${index}` }))
    expect(trimHistory(messages, 3, 100000)).toEqual(messages.slice(-3))
  })

  it('单条消息本身超预算时仍保留，避免把用户当轮提问裁掉', () => {
    const messages = [
      { role: 'user' as const, content: '旧消息' },
      { role: 'user' as const, content: '新'.repeat(500) },
    ]
    const kept = trimHistory(messages, 10, 50)
    expect(kept).toEqual([messages[1]])
  })

  it('空历史与零预算都安全', () => {
    expect(trimHistory([], 10, 100)).toEqual([])
    expect(trimHistory([{ role: 'user', content: 'x' }], 10, 0)).toHaveLength(1)
  })
})
