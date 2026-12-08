/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

/**
 * 模型清单：语音识别与文生视频设置页共用的「拉取模型 → 点选 / 手动填写」结果。
 *
 * remote 表示来自厂商的 /models 或百炼原生模型接口；builtin 表示接口不可用时的
 * 内置推荐。无论哪种来源，用户都可以继续手动输入任意模型 ID。
 */

export interface ModelListOption {
  id: string
  /** 厂商返回的展示名；为空时界面直接显示 id。 */
  label?: string
  /** 附加说明，例如能力标签或“客户端已适配”。 */
  note?: string
}

export interface ModelListResult {
  models: ModelListOption[]
  source: 'remote' | 'builtin'
  /** 展示给用户的结果说明或失败原因。 */
  message: string
}
