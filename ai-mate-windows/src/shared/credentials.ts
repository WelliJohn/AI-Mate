import type { CredentialKind } from './types'

export function credentialId(kind: CredentialKind, resourceId?: string): string {
  return kind === 'mcp' ? `mcp:${resourceId || ''}` : kind
}
