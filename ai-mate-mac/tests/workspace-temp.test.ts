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
import { createWorkspaceTemporaryDirectory, ensureWorkspaceTemporaryDirectory } from '../src/main/services/workspace-temp'

let workspace = ''
beforeEach(() => { workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'aimate-workspace-temp-')) })
afterEach(() => { fs.rmSync(workspace, { recursive: true, force: true }) })

describe('workspace temporary files', () => {
  it('uses the dedicated tmp directory inside the current workspace', async () => {
    const cloudDocs = await ensureWorkspaceTemporaryDirectory(workspace, 'cloud-docs')
    const command = await createWorkspaceTemporaryDirectory(workspace, 'sandbox-')
    expect(cloudDocs).toBe(path.join(workspace, '.workbuddy', 'tmp', 'cloud-docs'))
    expect(command).toContain(`${path.join(workspace, '.workbuddy', 'tmp', 'sandbox-')}`)
    expect(fs.statSync(cloudDocs).isDirectory()).toBe(true)
    expect(fs.statSync(command).isDirectory()).toBe(true)
  })
})
