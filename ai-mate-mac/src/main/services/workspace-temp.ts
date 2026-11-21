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
import { resolveAuthorizedPath } from './security'

export function workspaceTemporaryRoot(workspace: string): string {
  const root = resolveAuthorizedPath(path.join('.workbuddy', 'tmp'), workspace, [workspace], true)
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  return root
}

export async function ensureWorkspaceTemporaryDirectory(workspace: string, name: string): Promise<string> {
  if (!/^[a-zA-Z0-9._-]+$/.test(name) || name === '.' || name === '..') throw new Error('临时目录名称无效')
  const target = path.join(workspaceTemporaryRoot(workspace), name)
  await fs.promises.mkdir(target, { recursive: true, mode: 0o700 })
  return target
}

export async function createWorkspaceTemporaryDirectory(workspace: string, prefix: string): Promise<string> {
  return fs.promises.mkdtemp(path.join(workspaceTemporaryRoot(workspace), prefix))
}
