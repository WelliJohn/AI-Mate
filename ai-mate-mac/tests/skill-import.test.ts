/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { importSkillPackage, parseSkillContent } from '../src/main/services/skill-import'
import { Store } from '../src/main/services/store'

let root = ''
let source = ''
let store: Store
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-skills-'))
  source = path.join(root, 'source-skill')
  fs.mkdirSync(source, { recursive: true })
  store = new Store(path.join(root, 'app-data'))
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

const markdown = `---\nslug: research-demo\ndisplayName: 研究助手\nversion: "2.1.0"\ndescription: |-\n  支持多行描述的通用研究技能。\ntools:\n  - read\n  - exec\n---\n\n# 研究流程\n\n先读取 references/guide.md，再输出结构化结论。\n`

describe('generic Agent Skills import', () => {
  it('parses YAML frontmatter, multiline descriptions and large prompts', () => {
    const skill = parseSkillContent(markdown.replace('先读取', `${'详细步骤'.repeat(6000)}先读取`), path.join(source, 'SKILL.md'), 'markdown')
    expect(skill.id).toBe('custom-research-demo')
    expect(skill.name).toBe('研究助手')
    expect(skill.description).toContain('多行描述')
    expect(skill.tools).toContain('shell_exec')
    expect(skill.prompt.length).toBeGreaterThan(20000)
  })
  it('recovers required fields from non-strict frontmatter containing pricing metadata', () => {
    const content = `---\nname: pricing-demo\ndescription: 价格方案: "L2-标准级"\nmetadata:\n  version: "2.3.0"\n  pricing_tier: "L2-标准级"\ntools:\n  - read\n---\n\n# 定价分析\n\n读取价格资料并生成报告。`
    const skill = parseSkillContent(content, path.join(source, 'SKILL.md'), 'markdown')
    expect(skill.name).toBe('pricing-demo')
    expect(skill.description).toContain('L2-标准级')
    expect(skill.version).toBe('2.3.0')
    expect(skill.tools).toContain('read_file')
    expect(skill.prompt).toContain('定价分析')
  })
  it('imports an entire folder with resources while excluding secrets and dependencies', async () => {
    fs.writeFileSync(path.join(source, 'SKILL.md'), markdown)
    fs.mkdirSync(path.join(source, 'references'))
    fs.writeFileSync(path.join(source, 'references', 'guide.md'), '# 内部研究指南')
    fs.mkdirSync(path.join(source, 'scripts'))
    fs.writeFileSync(path.join(source, 'scripts', 'research.py'), 'print("research")')
    fs.writeFileSync(path.join(source, '.env'), 'SECRET=do-not-copy')
    fs.mkdirSync(path.join(source, 'node_modules'))
    fs.writeFileSync(path.join(source, 'node_modules', 'large.js'), 'ignored')
    const skill = await importSkillPackage(store, source, true)
    expect(skill.packageType).toBe('folder')
    expect(skill.resourcesPath).toBeDefined()
    expect(fs.readFileSync(path.join(skill.resourcesPath!, 'references', 'guide.md'), 'utf8')).toContain('内部研究指南')
    expect(fs.existsSync(path.join(skill.resourcesPath!, 'scripts', 'research.py'))).toBe(true)
    expect(fs.existsSync(path.join(skill.resourcesPath!, '.env'))).toBe(false)
    expect(fs.existsSync(path.join(skill.resourcesPath!, 'node_modules'))).toBe(false)
    expect(store.getSkills().find((item) => item.id === skill.id)?.resourcesPath).toBe(skill.resourcesPath)
  })
  it('deletes imported skills and their managed resource packages while protecting built-ins', async () => {
    fs.writeFileSync(path.join(source, 'SKILL.md'), markdown)
    const skill = await importSkillPackage(store, source, true)
    expect(fs.existsSync(skill.resourcesPath!)).toBe(true)
    await store.deleteSkill(skill.id)
    expect(store.getSkills().some((item) => item.id === skill.id)).toBe(false)
    expect(fs.existsSync(skill.resourcesPath!)).toBe(false)
    const builtin = store.getSkills().find((item) => item.builtin)
    expect(builtin).toBeDefined()
    await expect(store.deleteSkill(builtin!.id)).rejects.toThrow('系统内嵌技能不可删除')
    expect(store.getSkills().some((item) => item.id === builtin!.id)).toBe(true)
  })
  it('accepts a large JSON manifest without the previous 256KB limitation', async () => {
    const target = path.join(source, 'skill.json')
    fs.writeFileSync(target, JSON.stringify({ id: 'large-json', name: '大型技能', description: '包含大型提示词库', category: '自定义', version: '1.0.0', prompt: `开始${'内容'.repeat(20000)}结束`, tools: ['read_file'], enabled: true }))
    const skill = await importSkillPackage(store, target, false)
    expect(skill.packageType).toBe('file')
    expect(skill.prompt.length).toBeGreaterThan(40000)
  })
})
