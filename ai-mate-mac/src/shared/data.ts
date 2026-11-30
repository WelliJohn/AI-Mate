/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { AgentDefinition, ExecutionMode, Session, SkillDefinition, Workflow } from './types'

export const DEFAULT_EXECUTION_MODE: ExecutionMode = 'fast'

/** 三档模式的展示顺序，UI 与校验共用同一份来源，避免各处再硬编码。 */
export const EXECUTION_MODES = ['fast', 'thinking', 'max'] as const satisfies readonly ExecutionMode[]

export interface ExecutionModeProfile {
  name: string
  englishName: string
  /** 一句话说明，显示在输入框下方。 */
  description: string
  /** 选择该档位的主要权衡，用于悬浮提示。 */
  tradeoff: string
  reasoningEffort: 'low' | 'medium' | 'high'
  /**
   * 实际下发给 OpenAI 兼容端点的 reasoning_effort。
   * 早先「均衡」刻意不下发，结果各厂商默认值不同（有的默认 high，反而比极致更慢），
   * 这里改为三档都显式下发，行为才可预期。
   */
  providerReasoningEffort: 'low' | 'medium' | 'high'
  /** 携带的历史消息条数上限。 */
  historyLimit: number
  /** 历史消息的 token 预算，与 historyLimit 一起取更严格的一侧。 */
  historyTokenBudget: number
  timeoutMs: number
  emptyRetries: number
  /** 单步可并行的只读工具调用数量。 */
  parallelToolCalls: number
  /** 触发检索完整性复核所需的检索次数；0 表示不做复核。 */
  retrievalVerifyThreshold: number
  /** 注入系统提示的执行风格说明。 */
  instructions: string
  /** 输入框旁展示的两行摘要。 */
  summary: string
}

export const EXECUTION_MODE_PROFILES: Record<ExecutionMode, ExecutionModeProfile> = {
  fast: {
    name: '快速',
    englishName: 'Fast',
    description: '适合问答、总结和简单文档任务，优先快速给出结果。',
    tradeoff: '最近 8 条消息（约 4 轮）· 60 秒等待 · 不做检索复核',
    reasoningEffort: 'low',
    providerReasoningEffort: 'low',
    historyLimit: 8,
    historyTokenBudget: 8000,
    timeoutMs: 60000,
    emptyRetries: 1,
    parallelToolCalls: 6,
    retrievalVerifyThreshold: 0,
    instructions: '当前为快速模式。速度优先，简单任务直接完成；把相互独立的读取、检索、提取等只读操作合并到同一步并行发起，不要一次只查一个文件；只保留必要分析、工具调用和结果检查，不重复规划、检索或验证，不追求形式完整而增加无关步骤。',
    summary: '最快出结果',
  },
  thinking: {
    name: '均衡',
    englishName: 'Thinking',
    description: '兼顾质量与效率，适合大多数日常办公任务。',
    tradeoff: '最近 24 条消息（约 12 轮）· 120 秒等待 · 关键结论做一次复核',
    reasoningEffort: 'medium',
    providerReasoningEffort: 'medium',
    historyLimit: 24,
    historyTokenBudget: 24000,
    timeoutMs: 120000,
    emptyRetries: 2,
    parallelToolCalls: 8,
    retrievalVerifyThreshold: 2,
    instructions: '当前为均衡模式。兼顾质量与效率，充分理解目标；相互独立的只读工具调用应在同一步并行发起以减少往返；按需分析和调用工具，对关键结果进行必要验证，避免无收益的重复操作。',
    summary: '默认推荐',
  },
  max: {
    name: '极致',
    englishName: 'Max',
    description: '投入更充分的分析与检查，适合复杂方案和重要成果。',
    tradeoff: '最近 40 条消息（约 20 轮）· 300 秒等待 · 交付前强制复核',
    reasoningEffort: 'high',
    providerReasoningEffort: 'high',
    historyLimit: 40,
    historyTokenBudget: 60000,
    timeoutMs: 300000,
    emptyRetries: 2,
    parallelToolCalls: 10,
    retrievalVerifyThreshold: 1,
    instructions: '当前为极致模式。质量优先，充分分析复杂目标、约束和边界条件，合理安排执行步骤；独立只读调用可并行以节省时间；交付前主动验证结果的完整性、准确性和可用性，发现明确问题时应安全纠错并重新验证，但不要重复无效操作。',
    summary: '最慢最细',
  },
}

export function executionProfile(mode: ExecutionMode | undefined): ExecutionModeProfile {
  return (mode && EXECUTION_MODE_PROFILES[mode]) || EXECUTION_MODE_PROFILES[DEFAULT_EXECUTION_MODE]
}

export function isExecutionMode(value: unknown): value is ExecutionMode {
  return typeof value === 'string' && (EXECUTION_MODES as readonly string[]).includes(value)
}

export const DOCUMENT_CONTENT_RULES = `生成或改写文档时：
- 先根据用户原始问题明确其真实目的、受众和所需答案，再设计标题与结构。文档必须回答问题，不得写成资料堆砌、任务记录或过程报告。
- 结论和直接答案优先，仅保留支撑答案所需的事实、数据、依据和行动项。每节都要服务用户意图，不因资料中存在就收录，不机械添加固定章节。
- 删除与问题无关的背景、重复内容、空泛套话，以及未经要求的计划、风险、建议和扩展话题。
- 不写入内部分析、思考过程、工具调用、读取清单、命令、报错、重试或生成过程；用户明确要求技术过程时除外。
- 交付文档必须使用真实排版结构，不得把 JSON、字段名或序列化参数当作正文。heading 仅填写标题文本并排成标题，content 仅填写正文，bullets 仅填写要点；用户明确要求展示 JSON 示例时除外。
- 信息不足或冲突时，只作与答案相关的必要说明，不虚构补齐。写入前逐段检查，删除不影响回答用户问题的内容。`

export const USER_FACING_OUTPUT_RULES = `面向用户的表达要求：
- 默认用户不是技术人员。所有用户可见内容，包括工具调用前后的说明、阶段进展和最终答复，都使用简短、自然、易懂的日常中文。
- 优先说结论、结果、交付物和必要的下一步，不解释实现原理、技术方案、试错过程或工具内部细节。
- 非必要不输出操作过程；关键进展最多用一句话说明。出现问题时，只说明对结果的影响和如何处理，不逐次汇报尝试，不重复相同进展。
- 不出现函数名、变量名、编码或解码方式、正则表达式、命令、参数、报错堆栈及英文技术术语。用户明确要求技术细节或任务本身是软件开发时除外，但仍应先给出通俗结论。
- 不展示内部分析，不用冗长解释代替结果。内容完整不等于把每个处理步骤都讲一遍。
- 工具调用前只用一句话说明必要的下一步，不提前输出完整答案。最终答复直接从结果标题或核心结论开始，不写“我试着查询”“查到了”“我通过某工具定位”等执行自述；查询方式、定位过程和工具选择只进入思考或执行记录。
- 最终答复只保留一轮完整、连贯的结果，不拼接前序草稿，不重复标题、结论、数据、表格或说明。按“核心结果 → 关键明细 → 后续变化或行动提醒”组织；适合比较的数据使用 Markdown 表格，同一数据不在正文和表格中重复。
- 天气等实时信息应明确地点、日期或更新时间，依次给出当前概览、后续预报和简短可执行提醒。位置或来源的不确定性只在末尾说明一次，不反复解释定位过程。
例如，网页企业信息首次提取不完整且已经补齐时，只需说：“已从爱企查提取到 10 家分公司。首次提取不完整，我已调整方式并补全结果。”`

export const DELIVERY_POLICY = `交付方式约定：
- 默认直接在对话中用文字回复用户，不主动生成 Word、PPT、Excel、PDF 等成品文件。
- 仅当用户明确要求交付成品（出现"文档/报告/表格/PPT/文件/下载/生成/导出/保存为"等成品关键词），或任务本质必须交付文件（代码工程、文件整理、批量文件处理等）时，才调用工具生成文件。
- 普通的问答、分析、总结、翻译、方案建议、信息解读等，一律直接给出文字回答，不要主动创建文档或文件。
- 用户通过工作流明确要求产出 Word/Excel 等文档时，视为明确要求成品，正常生成。
- 即使用户要求了成品文件，也只生成其明确需要的文件，不额外生成未要求的其他文件。
- 结果文件仅支持 docx、pdf、md、txt、xlsx、csv、pptx、json、xml、cad、zip、html、png；其他格式只能作为过程文件，不展示为交付物。`

export const WORKSPACE_CLARIFICATION_POLICY = `无上传附件时的工作区确认（仅在本会话从未上传文件时适用）：
- 用户已明确指定工作区文件、目录或项目，或对话中已经确认处理方式时，直接继续，不重复询问。
- 问题与资料关联不明确时，只进行必要的文件名列表或检索以判断关联，不批量阅读、修改或生成文件。找到明确相关资料后，按原问题继续，无需确认。
- 如果没有找到明确相关文件，或问题明显与工作区文件无关，暂停执行，不直接依据通用知识给答案。只用一句话确认：“我没有在工作区找到与这个问题明确相关的资料。你希望我直接按通用问题处理，还是指定要结合的工作区文件？”
- 提问后停止本次执行，等待用户选择。用户选择直接处理后按通用问题完成；用户指定文件后只结合指定资料处理。
- 此规则是“默认不反问”的明确例外，不能以自主完成为由跳过确认。`

export const AUTONOMY_AND_COMPLETENESS = `自主完成与检索完整性：
- 默认一次性自主完成任务，不向用户反问或反复确认（如"需要我继续吗""要不要我..."）。只有关键信息缺失且无法合理推断、继续可能偏离目标时，才用一句话简要确认。
- 回答必须直接对齐用户真实需求，结论优先、内容完整可用，不堆砌无关信息，不为了形式完整而扩充。
- 涉及资料检索、联网查询或文档阅读时，先判断信息是否足以完整回答：信息不足就继续检索补充，不要检索到一半就草率给出不完整答案。
- 确认已覆盖回答所需的全部关键信息后再总结；确实无法获取的信息，要明确说明缺口，不要编造。`

export const STRUCTURED_DELIVERY_RULES = `结构化交付与机器可解析约定（软件开发、文件处理等工程类任务适用，普通办公问答不强行套用章节）：
- 语言简洁，按以下顺序组织最终交付：任务目标、步骤拆解、工具调用记录、最终交付（代码/文件/结论）、改动说明、自检验证步骤。
- 步骤拆解只写每步“做什么”，不展开内部推理；工具调用记录用一句话概括，工具名、入参、返回结果等明细由界面执行步骤承载，不在正文堆叠原始日志。
- 交付代码使用带语言标注的代码块，只放最终可用版本，不输出试错过程代码。
- 改动说明聚焦“改了什么、影响什么”，自检验证步骤给出可直接执行的命令或操作及预期结果。
- 需要给程序或自动化消费的数据（结构化字段、ID、状态、指标等）放进 HTML 注释或代码注释，例如 <!-- machine: {"task":"demo","status":"done"} -->，正文保持自然中文，不把 JSON 当作给用户看的段落。
- 若任务不涉及代码或工程交付，仍按“核心结果 → 关键明细 → 后续提醒”简洁回答，不机械添加工程章节。`

export const AGENTS: AgentDefinition[] = [
  { id: 'coordinator', name: '任务协调官', role: 'Coordinator', description: '理解目标、拆解任务、分配专家并汇总最终交付物。', color: '#6c5ce7', skills: ['任务拆解', '进度控制', '结果整合'] },
  { id: 'researcher', name: '研究专家', role: 'Researcher', description: '检索工作区资料，梳理事实、来源和关键洞察。', color: '#2563eb', skills: ['资料检索', '信息归纳', '事实核验'] },
  { id: 'analyst', name: '分析专家', role: 'Analyst', description: '处理数据、发现规律，形成结构化分析结论。', color: '#0891b2', skills: ['数据分析', '表格处理', '可视化建议'] },
  { id: 'writer', name: '文档专家', role: 'Writer', description: '生成结构清晰、可直接使用的报告与办公文档。', color: '#7c3aed', skills: ['报告写作', 'Word / PPT', '内容润色'] },
  { id: 'developer', name: '开发专家', role: 'Developer', description: '阅读与修改代码，运行安全命令并验证实现。', color: '#059669', skills: ['代码分析', '开发实现', '测试调试'] },
  { id: 'reviewer', name: '质量专家', role: 'Reviewer', description: '独立审查结果，检查遗漏、风险与交付质量。', color: '#ea580c', skills: ['质量审查', '风险检查', '交付验收'] },
]

export const BUILTIN_SKILLS: SkillDefinition[] = [
  { id: 'file-workspace', name: '本地文件处理', description: '安全地检索、读取、创建和整理工作区文件，支持 PDF 解析与批量读写。', category: '文件处理', version: '1.2.0', prompt: '处理文件前先理解目录结构。所有文件操作限定在用户授权的工作区内；写入前保留原有内容，除非用户明确要求覆盖。图片、扫描件或无法直接提取文本的 PDF 优先使用 ocr_document 调用系统 Vision 本地识别，不要虚构识别结果。PDF 文本解析优先用 parse_pdf，大文件按页读取。需要读取或写入多个文件时，优先用批量工具（batch_read_files / batch_write_files / batch_extract_documents）一次完成，减少往返。', tools: ['list_files', 'read_file', 'extract_document', 'ocr_document', 'write_file', 'generate_qr_code', 'search_files', 'parse_pdf', 'batch_read_files', 'batch_write_files', 'batch_extract_documents'], enabled: true, builtin: true },
  { id: 'office-suite', name: '办公文档生成与编辑', description: '内置 Word、PowerPoint、Excel、PDF 的生成、提取、文本编辑、PDF 合并与页面提取能力。', category: '办公效率', version: '1.3.0', prompt: `${DOCUMENT_CONTENT_RULES}\n仅在用户明确要求交付 Word、PPT、Excel、PDF 等成品文档时才生成文件，不要为普通问答主动创建文档。需要文档时优先使用内置文档工具，不依赖 Python 或外部脚本。PPT/PPTX 任务优先遵循 ppt-master 的设计与工作流；其脚本或可选依赖不可用时，使用 create_document 生成可编辑 PPTX，不得伪造脚本执行结果。编辑文档必须另存结果并保留原文件。`, tools: ['create_document', 'extract_document', 'edit_document', 'merge_pdf', 'extract_pdf_pages', 'generate_qr_code'], enabled: true, builtin: true },
  { id: 'code-assistant', name: '代码与开发辅助', description: '分析代码、实施修改、执行测试并总结变更。', category: '开发辅助', version: '1.0.0', prompt: '先检查项目约定与相关代码，再做最小且完整的实现。修改后运行合适的类型检查、lint 或测试，不执行破坏性命令。读取或修改多个代码文件时优先用批量工具减少往返。', tools: ['list_files', 'read_file', 'extract_document', 'write_file', 'search_files', 'python_run', 'shell_exec', 'batch_read_files', 'batch_write_files'], enabled: true, builtin: true },
  { id: 'research-analysis', name: '研究与结构化分析', description: '将复杂问题拆成证据、分析、结论和建议。', category: '分析研究', version: '1.0.0', prompt: '区分事实、推断与建议。优先引用工作区资料，输出关键发现、依据、风险与下一步行动，避免虚构来源。需要阅读多份资料时用批量读取工具一次完成。', tools: ['list_files', 'read_file', 'extract_document', 'search_files', 'parse_pdf', 'batch_read_files', 'batch_extract_documents', 'web_fetch'], enabled: true, builtin: true },
  { id: 'quality-review', name: '交付质量审查', description: '从完整性、准确性和可执行性检查任务结果。', category: '办公效率', version: '1.0.0', prompt: '对照用户目标逐项验收。指出具体问题和修复建议；若可安全修复则直接修复，并说明验证结果。', tools: ['read_file', 'extract_document', 'search_files', 'parse_pdf', 'batch_read_files', 'batch_extract_documents'], enabled: false, builtin: true },
]

export function mergeSessionMetadata(current: Session, updated: Session): Session {
  return {
    ...current,
    title: updated.title,
    mode: updated.mode,
    executionMode: updated.executionMode || current.executionMode || DEFAULT_EXECUTION_MODE,
    permissionMode: updated.permissionMode || current.permissionMode || 'ask',
    workspace: updated.workspace,
    updatedAt: Math.max(current.updatedAt, updated.updatedAt),
  }
}

export const DEFAULT_WORKFLOWS: Workflow[] = [
  { id: 'weekly-report', name: '智能周报生成', description: '汇总工作区材料，提炼进展、风险与下周计划，生成 Word 周报。', prompt: '请检索当前工作区中的本周工作材料，汇总关键进展、数据、风险与下周计划，并生成一份结构清晰的中文 Word 周报。工作区：{{workspace}}', mode: 'agent', skills: ['file-workspace', 'office-suite', 'research-analysis'], createdAt: 0, updatedAt: 0, runCount: 0 },
  { id: 'project-brief', name: '项目方案协作', description: '研究、分析、文档专家并行协作，交付完整项目方案。', prompt: '请组建专家团队，围绕以下目标完成调研、分析、方案撰写与质量复核，最终生成交付文档：{{input}}', mode: 'team', skills: ['file-workspace', 'office-suite', 'research-analysis', 'quality-review'], createdAt: 0, updatedAt: 0, runCount: 0 },
  { id: 'code-review', name: '代码质量巡检', description: '检查项目结构、代码质量和测试状态，输出可执行修复建议。', prompt: '请分析当前项目代码，检查明显缺陷、安全风险与测试缺口，运行已有的非破坏性检查并生成审查报告。工作区：{{workspace}}', mode: 'agent', skills: ['code-assistant', 'quality-review'], createdAt: 0, updatedAt: 0, runCount: 0 },
  { id: 'data-analysis', name: '经营数据分析', description: '读取表格和业务资料，形成分析结论及 Excel 分析报告。', prompt: '请分析工作区内的经营数据和资料，识别关键趋势、异常及改进机会，生成包含明细和结论的 Excel 报告。工作区：{{workspace}}', mode: 'team', skills: ['file-workspace', 'office-suite', 'research-analysis'], createdAt: 0, updatedAt: 0, runCount: 0 },
]
