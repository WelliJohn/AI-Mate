/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import fs from 'node:fs'
import path from 'node:path'
import { BUILTIN_SKILLS } from '../../shared/data'
import type { SkillDefinition } from '../../shared/types'
import { parseSkillContent } from './skill-import'

const anthropicSource = 'https://github.com/anthropics/skills'
const pptMasterSource = 'https://github.com/hugohe3/ppt-master'
const developmentSkills = new Set(['claude-api', 'frontend-design', 'mcp-builder', 'skill-creator', 'web-artifacts-builder', 'webapp-testing'])
const researchSkills = new Set(['academy-guide', 'discernment-nudge'])

function bundledRoot(): string | null {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  const candidates = [
    process.env.WORKBUDDY_BUILTIN_SKILLS,
    resourcesPath ? path.join(resourcesPath, 'builtin-skills') : undefined,
    path.resolve(process.cwd(), 'resources/builtin-skills'),
  ].filter((candidate): candidate is string => Boolean(candidate))
  return candidates.find((candidate) => fs.existsSync(candidate)) || null
}

function loadSkill(directory: string, id: string, enabled: boolean, source: string, license: string): SkillDefinition {
  const entry = path.join(directory, 'SKILL.md')
  const parsed = parseSkillContent(fs.readFileSync(entry, 'utf8'), entry, 'markdown')
  const category = id === 'ppt-master' || !developmentSkills.has(id) && !researchSkills.has(id) ? '办公效率' : developmentSkills.has(id) ? '开发辅助' : '分析研究'
  const tools = fs.existsSync(path.join(directory, 'scripts')) ? [...new Set([...parsed.tools, 'shell_exec'])] : parsed.tools
  return {
    ...parsed,
    id: id === 'ppt-master' ? id : `anthropic-${id}`,
    category,
    tools,
    enabled,
    builtin: true,
    resourcesPath: directory,
    packageType: 'folder',
    customCategory: id === 'ppt-master' ? '演示文稿' : 'Anthropic 官方',
    group: id === 'ppt-master' ? '文档与演示' : developmentSkills.has(id) ? '开发与设计' : '办公与创作',
    source,
    license,
  }
}

export function loadBundledSkills(): SkillDefinition[] {
  const root = bundledRoot()
  if (!root) return BUILTIN_SKILLS.map((skill) => ({ ...skill }))
  const skills = BUILTIN_SKILLS.map((skill) => ({ ...skill }))
  const anthropicRoot = path.join(root, 'anthropics')
  if (fs.existsSync(anthropicRoot)) {
    const directories = fs.readdirSync(anthropicRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory() && fs.existsSync(path.join(anthropicRoot, entry.name, 'SKILL.md'))).map((entry) => entry.name).sort()
    for (const id of directories) skills.push(loadSkill(path.join(anthropicRoot, id), id, false, anthropicSource, 'Apache-2.0'))
  }
  const pptMaster = path.join(root, 'ppt-master')
  if (fs.existsSync(path.join(pptMaster, 'SKILL.md'))) skills.push(loadSkill(pptMaster, 'ppt-master', true, pptMasterSource, 'MIT'))
  return skills
}
