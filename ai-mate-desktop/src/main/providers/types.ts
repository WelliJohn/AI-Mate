/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

/**
 * 主进程 Provider 类型统一从 shared 复用，保证渲染层与主进程同构。
 * 详见 src/shared/provider-types.ts。
 */
export {
  PROVIDER_TEMPLATES,
  templateFor,
  isKeylessAllowed,
} from '../../shared/provider-types'
export type {
  ProviderKind,
  ProviderModel,
  ProviderProfile,
  ProviderDraft,
  ProviderHealth,
  ProviderTemplate,
} from '../../shared/provider-types'
