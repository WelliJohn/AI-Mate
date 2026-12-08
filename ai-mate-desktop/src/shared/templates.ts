/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { AgentMode, ExecutionMode } from './types'

export const TEMPLATE_OUTPUTS = ['chat', 'docx', 'pptx', 'xlsx', 'pdf'] as const
export type TemplateOutput = typeof TEMPLATE_OUTPUTS[number]

export const TEMPLATE_COLORS = ['purple', 'blue', 'green', 'amber', 'rose', 'teal'] as const
export type TemplateColor = typeof TEMPLATE_COLORS[number]

export const TEMPLATE_PROMPT_MAX_LENGTH = 600

/**
 * 场景模板：用户在空会话里点一下就得到一条可直接发送的任务。
 *
 * 设计约束：
 * - 提示词自包含，不依赖用户额外补充信息也能跑通，降低首次使用门槛；
 * - 需要交付成品的模板在提示词里点明输出格式，配合 DELIVERY_POLICY 才会真的生成文件；
 * - `executionMode` 让模板自带合适档位，用户不必理解三档差异。
 */
export interface WorkTemplate {
  id: string
  category: string
  title: string
  description: string
  prompt: string
  output: TemplateOutput
  mode: Extract<AgentMode, 'agent' | 'team'>
  executionMode: ExecutionMode
  color: TemplateColor
}

const WORKSPACE_PLACEHOLDER = '{{workspace}}'

export const WORK_TEMPLATES: WorkTemplate[] = [
  {
    id: 'weekly-report',
    category: '文档创作',
    title: '做一份专业工作周报',
    description: '汇总进展、数据与计划，交付 Word 和 PDF',
    prompt: `请根据当前工作区中的本周工作材料，生成一份结构清晰的中文 Word 周报，并同时导出一份内容一致的 PDF。周报包含「本周关键进展」「关键数据」「风险与阻塞」「下周计划」四部分；每部分只写支撑结论的事实，不写执行过程。工作区：${WORKSPACE_PLACEHOLDER}`,
    output: 'docx',
    mode: 'agent',
    executionMode: 'thinking',
    color: 'purple',
  },
  {
    id: 'slides-from-docs',
    category: '演示制作',
    title: '把资料变成专业 PPT',
    description: '梳理结构、提炼要点，生成可编辑演示稿',
    prompt: '请阅读当前工作区中的资料，提炼核心观点，制作一份结构清晰、版式专业、可继续编辑的 PPT 演示稿。控制在 10 至 15 页，包含封面、目录、正文页与总结页；每页标题下不超过 4 个要点，长段落拆成要点而不是整段粘贴原文。',
    output: 'pptx',
    mode: 'agent',
    executionMode: 'thinking',
    color: 'amber',
  },
  {
    id: 'meeting-minutes',
    category: '文档创作',
    title: '整理一份会议纪要',
    description: '从录音转写或手写记录中提炼决议与待办',
    prompt: '请阅读当前工作区中的会议记录（可能是录音转写稿、速记或截图），整理成一份可执行的会议纪要，输出为 Word。包含「会议信息」「议题与结论」「决议事项」「待办清单（负责人 / 截止时间）」；区分事实与推断，记录中没提到的负责人或时间标注为「待确认」，不要编造。',
    output: 'docx',
    mode: 'agent',
    executionMode: 'thinking',
    color: 'blue',
  },
  {
    id: 'data-insights',
    category: '数据分析',
    title: '从表格里发现业务机会',
    description: '分析趋势与异常，生成清晰的 Excel 报告',
    prompt: '请分析当前工作区中的业务数据（Excel / CSV），提炼关键趋势、同比环比变化和异常点，生成一份包含原始数据页、分析结论页与图表页的 Excel 报告。结论要写明支撑它的具体数值，不要只给定性判断。',
    output: 'xlsx',
    mode: 'agent',
    executionMode: 'thinking',
    color: 'green',
  },
  {
    id: 'contract-review',
    category: '合规风控',
    title: '审阅一份合同要点',
    description: '提取关键条款，标出风险与缺失项',
    prompt: '请阅读当前工作区中的合同文本，提取「主体与标的」「金额与支付条件」「履行期限」「违约责任」「争议解决」等关键条款，并单独列出对我方不利或表述含糊的风险点，以及合同中缺失的常见条款。输出为 Word 审阅意见，只做提示，不构成法律意见。',
    output: 'docx',
    mode: 'agent',
    executionMode: 'max',
    color: 'rose',
  },
  {
    id: 'project-proposal',
    category: '方案策划',
    title: '写一份完整项目方案',
    description: '调研、分析、撰写、复核由专家团队协作',
    prompt: '请组建专家团队完成下面的任务：先调研工作区中的背景资料，再做可行性分析，写出完整方案文档（Word）并做一次质量复核。目标：为下一个季度的核心业务提出可落地的改进方案，包含现状问题、目标、具体举措、资源需求、时间表与风险应对。',
    output: 'docx',
    mode: 'team',
    executionMode: 'max',
    color: 'purple',
  },
  {
    id: 'competitive-analysis',
    category: '方案策划',
    title: '做一次竞品分析',
    description: '多角色并行调研，输出对比表与结论',
    prompt: '请组建团队完成竞品分析：研究专家整理竞品信息，分析专家做功能与定价对比，文档专家输出报告。最终交付一份 Word 报告，包含竞品清单、功能对比表、定价对比表、优劣势结论与建议，信息不足处标注待验证，不要虚构竞品数据。',
    output: 'docx',
    mode: 'team',
    executionMode: 'max',
    color: 'teal',
  },
  {
    id: 'summarize-docs',
    category: '阅读理解',
    title: '长文档快速读懂',
    description: '一篇摘要 + 关键结论，直接文字回答',
    prompt: '请阅读当前工作区中的长文档（PDF / Word 均可），先用 3 句话给出整体结论，再按章节列出关键要点，最后指出值得单独关注的数字、日期或风险。直接文字回答即可，不需要生成文件。',
    output: 'chat',
    mode: 'agent',
    executionMode: 'fast',
    color: 'blue',
  },
  {
    id: 'translate-polish',
    category: '写作润色',
    title: '翻译并润色一份文稿',
    description: '中英互译，保持术语与格式一致',
    prompt: '请把当前工作区中的文稿翻译成目标语言（中文译英文、英文译中文）；先判断源语言，术语前后保持一致，保留原有段落与标题层级。翻译完成后单独列出一节「翻译说明」，列出你处理的歧义点与术语选择。直接文字回答即可。',
    output: 'chat',
    mode: 'agent',
    executionMode: 'thinking',
    color: 'green',
  },
  {
    id: 'batch-rename',
    category: '文件整理',
    title: '批量整理工作区文件',
    description: '按规则归类重命名，先出方案再执行',
    prompt: '请扫描当前工作区的文件，按内容与类型给出一套归类与重命名方案（按「类型 / 项目 / 日期」中的一种规则），先输出方案表格供我确认，等我确认后再实际移动或重命名。不要删除任何文件。',
    output: 'chat',
    mode: 'agent',
    executionMode: 'thinking',
    color: 'amber',
  },
  {
    id: 'spreadsheet-cleanup',
    category: '数据分析',
    title: '清洗一份脏表格',
    description: '去重、补格式、统一口径',
    prompt: '请检查当前工作区中的 Excel / CSV 表格，找出重复行、空值、格式不一致、数据类型错误与口径冲突，生成一份清洗后的新表格（不要覆盖原文件），并附一页「清洗说明」列出每个处理动作和受影响的行数。',
    output: 'xlsx',
    mode: 'agent',
    executionMode: 'thinking',
    color: 'teal',
  },
  {
    id: 'research-brief',
    category: '阅读理解',
    title: '就一个主题做研究简报',
    description: '检索工作区资料，形成带出处的结论',
    prompt: '请围绕下面的主题做研究简报，优先使用当前工作区中的资料，给出结论、关键依据与不确定性。每条结论后面标注来自哪个文件；工作区资料不足时明确说明缺口，不要用通用知识补齐当作资料内容。主题：我当前项目最需要优先解决的问题是什么？',
    output: 'chat',
    mode: 'agent',
    executionMode: 'max',
    color: 'rose',
  },
]

/** 按当前智能办公模式返回可用模板，团队模板只在团队模式出现。 */
export function templatesForMode(mode: AgentMode): WorkTemplate[] {
  const normalized = mode === 'team' ? 'team' : 'agent'
  return WORK_TEMPLATES.filter((template) => template.mode === normalized)
}

/** 把 {{workspace}} 替换为真实路径；未提供时移除占位符，避免把模板变量发给模型。 */
export function templatePrompt(template: WorkTemplate, workspace?: string): string {
  const target = workspace?.trim()
  return template.prompt.replaceAll(WORKSPACE_PLACEHOLDER, target ? target : '').replace(/\s+([，。；、])/g, '$1').trim()
}
