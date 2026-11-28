/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

/**
 * 外部开源技能目录（SkillHub 跳转入口）。
 *
 * 合规边界：本应用仅提供跳转入口，不托管、不镜像、不分发任何第三方技能内容。
 * 收录标准（缺一不可）：
 *   1. 官方或开放标准维护方，非个人搬运/盗版镜像；
 *   2. 仓库可公开访问，且具备明确的开源许可证或源码可读声明；
 *   3. 使用 Agent Skills 开放格式（SKILL.md），与本应用本地导入格式兼容。
 * 每张卡片必须标注版权归属与许可证，用户跳转后在源站下载、自行核对许可证再导入。
 */
export interface ExternalSkillSource {
  id: string
  /** 展示名称。 */
  name: string
  /** 维护方/版权归属，用于版权声明。 */
  publisher: string
  /** 官方跳转地址（仅 https，主进程 setWindowOpenHandler 会再次校验）。 */
  url: string
  /** 许可证简述，详细条款以源仓库 LICENSE 为准。 */
  license: string
  /** 一句话说明收录内容与用途。 */
  description: string
  /** 标签：官方仓库 / 开放标准。 */
  badge: '官方仓库' | '开放标准'
}

export const EXTERNAL_SKILL_SOURCES: ExternalSkillSource[] = [
  {
    id: 'anthropic-skills',
    name: 'Anthropic 官方技能仓库',
    publisher: 'Anthropic, PBC',
    url: 'https://github.com/anthropics/skills',
    license: '示例技能多为 Apache-2.0；docx/pdf/pptx/xlsx 为源码可读（source-available），以各目录 LICENSE.txt 为准',
    description: 'Agent Skills 的官方参考实现：文档处理、品牌规范、前端设计、Web 测试等 17+ 技能，可下载 SKILL.md 与脚本后本地导入。',
    badge: '官方仓库',
  },
  {
    id: 'agentskills-io',
    name: 'Agent Skills 开放标准站',
    publisher: 'Agent Skills 开放标准社区',
    url: 'https://agentskills.io',
    license: '开放格式规范，跨产品可移植',
    description: 'Agent Skills 开放标准的文档中心：格式规范、快速上手与兼容客户端展示，了解 SKILL.md 结构与技能编写方法。',
    badge: '开放标准',
  },
  {
    id: 'agentskills-spec-repo',
    name: 'Agent Skills 标准仓库',
    publisher: 'Agent Skills 开放标准社区',
    url: 'https://github.com/agentskills/agentskills',
    license: 'Apache-2.0',
    description: '开放标准的规范与文档源码仓库（GitHub 组织维护），可查阅标准演进、提交 Issue 或参与贡献。',
    badge: '开放标准',
  },
]
