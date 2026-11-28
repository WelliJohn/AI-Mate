/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { describe, expect, it } from 'vitest'
import { EXTERNAL_SKILL_SOURCES } from '../src/renderer/components/skills/external-sources'

describe('外部开源技能跳转目录（合规校验）', () => {
  it('至少收录官方仓库与开放标准两类来源', () => {
    const badges = new Set(EXTERNAL_SKILL_SOURCES.map((source) => source.badge))
    expect(badges.has('官方仓库')).toBe(true)
    expect(badges.has('开放标准')).toBe(true)
  })

  it('每个来源都有唯一 id、版权方、许可证声明与 https 官方地址', () => {
    const ids = new Set<string>()
    for (const source of EXTERNAL_SKILL_SOURCES) {
      expect(source.id).toBeTruthy()
      expect(ids.has(source.id)).toBe(false)
      ids.add(source.id)
      expect(source.publisher.trim().length).toBeGreaterThan(0)
      expect(source.license.trim().length).toBeGreaterThan(0)
      expect(source.description.trim().length).toBeGreaterThan(0)
      expect(source.url.startsWith('https://')).toBe(true)
      // 仅允许 GitHub 官方组织与开放标准站，避免个人镜像/盗版源。
      expect(/^https:\/\/(github\.com\/(anthropics|agentskills)\/|agentskills\.io\/?)/.test(source.url)).toBe(true)
    }
  })

  it('Anthropic 官方仓库如实标注 source-available 与按目录 LICENSE 为准，不做单一开源承诺', () => {
    const anthropic = EXTERNAL_SKILL_SOURCES.find((source) => source.id === 'anthropic-skills')
    expect(anthropic).toBeDefined()
    expect(anthropic!.license).toContain('Apache-2.0')
    expect(anthropic!.license).toMatch(/source-available|LICENSE\.txt/)
  })

  it('开放标准仓库使用 Apache-2.0 许可证', () => {
    const specRepo = EXTERNAL_SKILL_SOURCES.find((source) => source.id === 'agentskills-spec-repo')
    expect(specRepo?.license).toBe('Apache-2.0')
  })
})
