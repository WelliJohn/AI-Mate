import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppSettings, AppUpdateInfo } from '../src/shared/types'

const mocks = vi.hoisted(() => ({
  userData: { current: '' },
  quit: vi.fn(),
  openPath: vi.fn(async () => ''),
  showItemInFolder: vi.fn(),
}))

vi.mock('electron', () => ({
  app: { getVersion: () => '4.6.0', getPath: () => mocks.userData.current, quit: mocks.quit },
  BrowserWindow: class {},
  shell: { openPath: mocks.openPath, showItemInFolder: mocks.showItemInFolder },
}))

import { WindowsUpdateManager } from '../src/main/services/windows-updater'

const settings = { cloud: { serverUrl: 'https://mate.example.com/api', loggedInAt: 1 } } as AppSettings
const UPDATE_INFO: AppUpdateInfo = {
  hasUpdate: true,
  latestVersion: '4.7.0',
  releaseNotes: 'Windows 更新链路对齐',
  forceUpdate: 0,
  downloadUrl: 'https://cdn.example.com/AI-Mate-4.7.0-Windows-Setup-x64.exe',
  fileName: 'AI-Mate-4.7.0-Windows-Setup-x64.exe',
  fileSize: 0,
  sha256: '',
} as AppUpdateInfo

const temporaryDirectories: string[] = []
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  mocks.quit.mockClear()
  mocks.openPath.mockClear()
  await Promise.all(temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })))
})
beforeEach(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aimate-win-updater-'))
  temporaryDirectories.push(directory)
  mocks.userData.current = directory
})

function checkPayload(data: Partial<AppUpdateInfo> & { hasUpdate: boolean }) {
  return { json: async () => ({ code: 200, data }) }
}

function streamResponse(bytes: Uint8Array) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
  return { ok: true, status: 200, body, headers: new Headers({ 'content-length': String(bytes.length) }) }
}

function createManager() {
  return new WindowsUpdateManager(() => null)
}

describe('WindowsUpdateManager', () => {
  it('marks the app up-to-date when the server has no newer release', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(checkPayload({ hasUpdate: false })))
    const manager = createManager()
    const info = await manager.check(settings, false)
    expect(info.hasUpdate).toBe(false)
    expect(manager.getState()).toMatchObject({ phase: 'up-to-date', forceUpdate: false })
    const requested = String((fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0])
    expect(requested).toContain('platform=windows')
    expect(requested).toContain('version=4.6.0')
  })

  it('exposes release notes and the force flag from the admin release policy', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(checkPayload({ ...UPDATE_INFO, forceUpdate: 1 })))
    const manager = createManager()
    await manager.check(settings, true)
    expect(manager.getState()).toMatchObject({
      phase: 'available',
      latestVersion: '4.7.0',
      releaseNotes: 'Windows 更新链路对齐',
      forceUpdate: true,
    })
  })

  it('recovers on the next check after a failed request', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('request failed')))
    const manager = createManager()
    await expect(manager.check(settings, true)).rejects.toThrow('request failed')
    expect(manager.getState().phase).toBe('error')
    expect(manager.getState().message).toContain('request failed')

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(checkPayload({ hasUpdate: false })))
    await manager.check(settings, true)
    expect(manager.getState().phase).toBe('up-to-date')
  })

  it('surfaces a non-200 business code as a check error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ code: 500, msg: '服务暂不可用' }) }))
    const manager = createManager()
    await expect(manager.check(settings, true)).rejects.toThrow('服务暂不可用')
    expect(manager.getState()).toMatchObject({ phase: 'error', message: '服务暂不可用' })
  })

  it('serializes concurrent downloads, verifies SHA-256 and reports progress', async () => {
    const bytes = Buffer.from('windows-installer-bytes')
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(checkPayload({ ...UPDATE_INFO, sha256 }))
      .mockResolvedValueOnce(streamResponse(bytes)))
    const manager = createManager()
    await manager.check(settings, false)

    const first = manager.download()
    const second = manager.download()
    expect(manager.getState().phase).toBe('downloading')
    await Promise.all([first, second])
    // 第二次 download() 复用进行中的任务，不会重复请求安装包。
    expect((fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.length).toBe(2)

    expect(manager.getState()).toMatchObject({ phase: 'downloaded', downloadedFile: expect.stringContaining('AI-Mate-4.7.0-Windows-Setup-x64.exe') })
    expect(manager.getState().progress).toMatchObject({ percent: 100, transferred: bytes.length, total: bytes.length })
    const stored = await fs.readFile(path.join(mocks.userData.current, 'updates', UPDATE_INFO.fileName as string))
    expect(Buffer.compare(stored, bytes)).toBe(0)
  })

  it('blocks installation when the SHA-256 digest does not match', async () => {
    const bytes = Buffer.from('tampered-installer')
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(checkPayload({ ...UPDATE_INFO, sha256: 'f'.repeat(64) }))
      .mockResolvedValueOnce(streamResponse(bytes)))
    const manager = createManager()
    await manager.check(settings, false)
    await expect(manager.download()).rejects.toThrow('SHA-256 不一致')
    expect(manager.getState().phase).toBe('error')
    // 校验失败的临时文件必须清理，不能留在更新目录里被误装。
    const entries = await fs.readdir(path.join(mocks.userData.current, 'updates'))
    expect(entries).toEqual([])
  })

  it('refuses to download without an update and to install before downloading', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(checkPayload({ hasUpdate: false })))
    const manager = createManager()
    await manager.check(settings, false)
    await expect(manager.download()).rejects.toThrow('暂无可下载的更新')
    await expect(manager.install()).rejects.toThrow('尚未下载')
    expect(mocks.openPath).not.toHaveBeenCalled()
  })

  it('launches the NSIS installer detached and quits so it can replace the app', async () => {
    const bytes = Buffer.from('nsis-setup')
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(checkPayload({ ...UPDATE_INFO }))
      .mockResolvedValueOnce(streamResponse(bytes)))
    const manager = createManager()
    await manager.check(settings, false)
    await manager.download()

    vi.useFakeTimers()
    await manager.install()
    expect(mocks.openPath).toHaveBeenCalledWith(expect.stringContaining('AI-Mate-4.7.0-Windows-Setup-x64.exe'))
    expect(mocks.quit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(300)
    expect(mocks.quit).toHaveBeenCalledTimes(1)
  })

  it('opens the containing folder for non-executable packages instead of running them', async () => {
    const bytes = Buffer.from('portable-zip')
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(checkPayload({ ...UPDATE_INFO, fileName: 'AI-Mate-4.7.0-Windows-Portable-x64.zip' }))
      .mockResolvedValueOnce(streamResponse(bytes)))
    const manager = createManager()
    await manager.check(settings, false)
    await manager.download()
    await manager.install()
    expect(mocks.showItemInFolder).toHaveBeenCalledWith(expect.stringContaining('.zip'))
    expect(mocks.openPath).not.toHaveBeenCalled()
  })

  it('only polls the release feed after login', async () => {
    const fetchMock = vi.fn().mockResolvedValue(checkPayload({ hasUpdate: false }))
    vi.stubGlobal('fetch', fetchMock)
    const manager = createManager()
    manager.start(() => ({ cloud: { serverUrl: 'http://localhost:8080', loggedInAt: undefined } } as AppSettings))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fetchMock).not.toHaveBeenCalled()

    manager.start(() => settings)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    manager.stop()
  })
})
