import { describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { knowledgeApiBase, fetchCloudDocDocuments, fetchCloudDocFolders, addCloudDocReference, searchCloudDocContent, decodeCloudDocText, readCloudDocContent, readCloudDocExtractedText, uploadCloudDocFiles } from '../src/main/services/knowledge-api'
import { isCloudDocTextPreviewable, splitCloudDocFolders, flattenCloudDocFolders, findPersonalRoot, findStandardRoot } from '../src/shared/clouddoc'
import type { CloudDocFolder } from '../src/shared/types'
import CloudDocsPanel from '../src/renderer/components/skills/CloudDocsPanel'

describe('knowledgeApiBase', () => {
  it('maps the local main server to the direct knowledge port', () => {
    expect(knowledgeApiBase('http://localhost:8080')).toBe('http://localhost:18082/api')
    expect(knowledgeApiBase('http://127.0.0.1:8080')).toBe('http://127.0.0.1:18082/api')
  })

  it('keeps addresses that already point at the knowledge server', () => {
    expect(knowledgeApiBase('http://localhost:18082')).toBe('http://localhost:18082/api')
    expect(knowledgeApiBase('http://localhost:18082/api')).toBe('http://localhost:18082/api')
  })

  it('falls back to the same-origin /kb-api proxy', () => {
    expect(knowledgeApiBase('http://localhost:8081')).toBe('http://localhost:8081/kb-api')
    expect(knowledgeApiBase('https://mate.example.com')).toBe('https://mate.example.com/kb-api')
    expect(knowledgeApiBase('https://mate.example.com/aimate/api')).toBe('https://mate.example.com/aimate/kb-api')
  })
})

describe('cloud doc requests', () => {
  it('builds the documents query and sends the bearer token', async () => {
    let capturedUrl = ''
    let capturedInit: RequestInit | undefined
    const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url)
      capturedInit = init
      return new Response(JSON.stringify({ content: [], totalElements: 0, totalPages: 0, number: 0, size: 10 }), { status: 200 })
    }) as unknown as typeof fetch

    const page = await fetchCloudDocDocuments('http://kb/api', 'token-1', { folderId: 5, keyword: '合同', page: 2, size: 10, personalOnly: true }, fetcher)

    expect(capturedUrl).toBe('http://kb/api/documents?folderId=5&keyword=%E5%90%88%E5%90%8C&personalOnly=true&page=2&size=10')
    expect((capturedInit?.headers as Record<string, string>).Authorization).toBe('Bearer token-1')
    expect(page.totalElements).toBe(0)
  })

  it('surfaces backend business error messages', async () => {
    const fetcher = (async () => new Response(
      JSON.stringify({ status: 400, code: 'FOLDER_NOT_EMPTY', message: '目录含子目录或活动文档，不能删除' }),
      { status: 400 },
    )) as unknown as typeof fetch

    await expect(fetchCloudDocFolders('http://kb/api', 'token-1', fetcher))
      .rejects.toThrow('目录含子目录或活动文档，不能删除')
  })

  it('maps 401 to a re-login message', async () => {
    const fetcher = (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch

    await expect(fetchCloudDocFolders('http://kb/api', 'token-1', fetcher))
      .rejects.toThrow('登录已失效')
  })
})

describe('cloud doc preview helpers', () => {
  it('recognizes text-previewable extensions', () => {
    expect(isCloudDocTextPreviewable('md')).toBe(true)
    expect(isCloudDocTextPreviewable('TXT')).toBe(true)
    expect(isCloudDocTextPreviewable('.csv')).toBe(true)
    expect(isCloudDocTextPreviewable('pdf')).toBe(false)
    expect(isCloudDocTextPreviewable('docx')).toBe(false)
  })
})

describe('folder tree splitting', () => {
  const personalRoot: CloudDocFolder = {
    id: 1, parentId: null, name: '我的云文档', permission: 'MANAGE', ownerUserId: 7, children: [
      { id: 2, parentId: 1, name: '合同归档', permission: 'MANAGE', ownerUserId: 7, children: [] },
    ],
  }
  const standardRoot: CloudDocFolder = {
    id: 100, parentId: null, name: '国家标准库', permission: 'READ', standardRoot: true, children: [
      { id: 101, parentId: 100, name: '医药卫生', permission: 'READ', standardRoot: true, children: [] },
    ],
  }

  it('separates personal, shared and standard roots without making a new personal space look non-empty', () => {
    const sharedRoot: CloudDocFolder = { id: 50, parentId: null, name: '知识库', permission: 'READ', ownerUserId: null, children: [] }
    const emptyPersonalRoot = { ...personalRoot, children: [] }
    const { personalTree, standardTree, sharedTree } = splitCloudDocFolders([sharedRoot, emptyPersonalRoot, standardRoot])
    expect(personalTree).toEqual([])
    expect(sharedTree.map((folder) => folder.id)).toEqual([50])
    expect(standardTree.map((folder) => folder.id)).toEqual([100])
    expect(splitCloudDocFolders([personalRoot, standardRoot]).personalTree.map((folder) => folder.id)).toEqual([2])
  })

  it('locates personal and standard roots independently', () => {
    expect(findPersonalRoot([personalRoot, standardRoot])?.id).toBe(1)
    expect(findStandardRoot([personalRoot, standardRoot])?.id).toBe(100)
  })

  it('flattens with depth and respects the collapsed set', () => {
    const expanded = flattenCloudDocFolders([personalRoot])
    expect(expanded.map(({ folder }) => folder.id)).toEqual([1, 2])
    const collapsed = flattenCloudDocFolders([personalRoot], new Set([1]))
    expect(collapsed.map(({ folder }) => folder.id)).toEqual([1])
  })
})

describe('reference and content search requests', () => {
  it('posts a standard-document reference with the target personal folder', async () => {
    let capturedUrl = ''
    let capturedInit: RequestInit | undefined
    const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url)
      capturedInit = init
      return new Response(JSON.stringify({ referenceId: 9, sourceDocumentId: 5, targetFolderId: 2, sourceFolderId: 100, referencedAt: '2026-01-01', document: {} }), { status: 200 })
    }) as unknown as typeof fetch

    await addCloudDocReference('http://kb/api', 'token-1', 5, 2, fetcher)

    expect(capturedUrl).toBe('http://kb/api/documents/5/references')
    expect(capturedInit?.method).toBe('POST')
    expect((capturedInit?.body as string)).toContain('"folderId":2')
    expect((capturedInit?.headers as Record<string, string>).Authorization).toBe('Bearer token-1')
  })

  it('builds the full-text search query against the dedicated search endpoint', async () => {
    let capturedUrl = ''
    const fetcher = (async (url: string | URL | Request) => {
      capturedUrl = String(url)
      return new Response(JSON.stringify({ content: [], totalElements: 0, totalPages: 0, number: 0, size: 10 }), { status: 200 })
    }) as unknown as typeof fetch

    await searchCloudDocContent('http://kb/api', 'token-1', { keyword: '违约责任', folderId: 2, page: 0, size: 10, personalOnly: true }, fetcher)

    expect(capturedUrl).toBe('http://kb/api/documents/search?keyword=%E8%BF%9D%E7%BA%A6%E8%B4%A3%E4%BB%BB&folderId=2&personalOnly=true&page=0&size=10')
  })

  it('rejects an empty full-text keyword', async () => {
    await expect(searchCloudDocContent('http://kb/api', 'token-1', { keyword: '   ' }))
      .rejects.toThrow('关键词')
  })
})

describe('cloud document content and uploads', () => {
  it('decodes UTF-8 and common GBK text without mojibake', async () => {
    expect(decodeCloudDocText(Uint8Array.from([0xD6, 0xD0, 0xCE, 0xC4]).buffer)).toBe('中文')
    const fetcher = (async () => new Response(Uint8Array.from([0xD6, 0xD0, 0xCE, 0xC4]), { status: 200 })) as unknown as typeof fetch
    await expect(readCloudDocContent('http://kb/api', 'token', 1, fetcher)).resolves.toBe('中文')
  })

  it('reads extracted PDF/Office paragraphs without downloading source bytes', async () => {
    const fetcher = (async (url: string | URL | Request) => {
      expect(String(url)).toContain('/documents/8/chunks?page=0&size=100')
      return new Response(JSON.stringify({ content: [{ parentIndex: 1, content: '第二段' }, { parentIndex: 0, content: '第一段' }], totalPages: 1 }), { status: 200 })
    }) as unknown as typeof fetch
    await expect(readCloudDocExtractedText('http://kb/api', 'token', 8, fetcher)).resolves.toEqual({ text: '第一段\n\n第二段', truncated: false })
  })

  it('returns per-file upload results and keeps earlier successes visible', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aimate-upload-test-'))
    const valid = path.join(directory, 'valid.md')
    await fs.writeFile(valid, '# 验收')
    try {
      const fetcher = (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch
      const result = await uploadCloudDocFiles('http://kb/api', 'token', 2, [valid, path.join(directory, 'bad.exe')], fetcher)
      expect(result.uploaded).toBe(1)
      expect(result.failed).toBe(1)
      expect(result.failures[0].message).toContain('格式不支持')
    } finally { await fs.rm(directory, { recursive: true, force: true }) }
  })
})

describe('CloudDocsPanel', () => {
  it('renders the section switch, folder panel and document table shell', () => {
    const html = renderToStaticMarkup(<CloudDocsPanel notify={() => undefined} />)
    expect(html).toContain('clouddoc-panel')
    expect(html).toContain('个人目录')
    expect(html).toContain('国家标准库')
    expect(html).toContain('上传文档')
  })
})
