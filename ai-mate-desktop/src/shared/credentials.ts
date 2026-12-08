/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import type { CredentialKind } from './types'

export function credentialId(kind: CredentialKind, resourceId?: string): string {
  return kind === 'mcp' ? `mcp:${resourceId || ''}` : kind
}
