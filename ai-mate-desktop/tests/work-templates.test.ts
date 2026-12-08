/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { describe, expect, it } from 'vitest'
import { EXECUTION_MODES, isExecutionMode } from '../src/shared/data'
import { TEMPLATE_OUTPUTS, TEMPLATE_PROMPT_MAX_LENGTH, WORK_TEMPLATES, templatesForMode, templatePrompt } from '../src/shared/templates'

describe('场景模板库', () => {
  it('至少提供 10 个可直接点击的场景，覆盖问答与三类办公交付物', () => {
    expect(WORK_TEMPLATES.length).toBeGreaterThanOrEqual(10)
    const outputs = new Set(WORK_TEMPLATES.map((template) => template.output))
    expect(outputs.has('chat')).toBe(true)
    expect(outputs.has('docx')).toBe(true)
    expect(outputs.has('pptx')).toBe(true)
    expect(outputs.has('xlsx')).toBe(true)
  })

  it('每个模板 id 唯一且字段非空', () => {
    const ids = new Set<string>()
    for (const template of WORK_TEMPLATES) {
      expect(template.id).toMatch(/^[a-z0-9-]+$/)
      expect(ids.has(template.id)).toBe(false)
      ids.add(template.id)
      expect(template.category.trim().length).toBeGreaterThan(0)
      expect(template.title.trim().length).toBeGreaterThan(0)
      expect(template.description.trim().length).toBeGreaterThan(0)
      expect(template.prompt.trim().length).toBeGreaterThan(0)
      expect(template.prompt.length).toBeLessThanOrEqual(TEMPLATE_PROMPT_MAX_LENGTH)
    }
  })

  it('输出格式、智能办公模式与执行模式全部在允许集合内', () => {
    for (const template of WORK_TEMPLATES) {
      expect(TEMPLATE_OUTPUTS).toContain(template.output)
      expect(['agent', 'team']).toContain(template.mode)
      expect(isExecutionMode(template.executionMode)).toBe(true)
      expect(EXECUTION_MODES).toContain(template.executionMode)
      expect(['purple', 'blue', 'green', 'amber', 'rose', 'teal']).toContain(template.color)
    }
  })

  it('要求交付成品文件的模板必须在提示词里点明格式，避免模型只回文字', () => {
    const expectFormat: Record<string, RegExp> = { docx: /Word/, pptx: /PPT/, xlsx: /Excel/, pdf: /PDF/ }
    for (const template of WORK_TEMPLATES) {
      const pattern = expectFormat[template.output]
      if (pattern) expect(template.prompt).toMatch(pattern)
    }
  })

  it('按模式筛选只返回该模式可用模板，且团队模板不外泄到单 Agent 模式', () => {
    const agentTemplates = templatesForMode('agent')
    const teamTemplates = templatesForMode('team')
    expect(agentTemplates.every((template) => template.mode === 'agent')).toBe(true)
    expect(teamTemplates.every((template) => template.mode === 'team')).toBe(true)
    expect(agentTemplates.length).toBeGreaterThan(0)
    expect(teamTemplates.length).toBeGreaterThan(0)
    expect(agentTemplates.length + teamTemplates.length).toBe(WORK_TEMPLATES.length)
  })

  it('填写工作区时替换占位符，未提供时移除占位符而不是留下模板变量', () => {
    const template = WORK_TEMPLATES.find((item) => item.prompt.includes('{{workspace}}'))
    expect(template).toBeDefined()
    expect(templatePrompt(template!, '/Users/me/工作区')).toContain('/Users/me/工作区')
    const bare = templatePrompt(template!)
    expect(bare).not.toContain('{{workspace}}')
  })
})
