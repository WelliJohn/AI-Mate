import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { extractImageContent, isImageAttachment, parseVisionOcrText, shouldIncludeWorkspace, visionImage } from '../src/main/agent/attachment-content'
import type { ModelClient } from '../src/main/agent/model'
import { executeLocalTool } from '../src/main/tools/local'

let root = ''

beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmax-attachment-content-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('attachment workspace policy', () => {
  it('opens the workspace only for explicit combined-analysis instructions', () => {
    expect(shouldIncludeWorkspace('请结合工作区文件和上传附件一起分析')).toBe(true)
    expect(shouldIncludeWorkspace('读取当前项目代码并参考附件修改')).toBe(true)
    expect(shouldIncludeWorkspace('analyze the workspace and this image')).toBe(true)
    expect(shouldIncludeWorkspace('不用核对工作区的其他文件，只看附件')).toBe(false)
    expect(shouldIncludeWorkspace('仅根据上传图片回答')).toBe(false)
    expect(shouldIncludeWorkspace('继续分析刚才的内容')).toBe(false)
  })

  it('limits read tools to uploaded files while retaining skill resources', async () => {
    const upload = path.join(root, 'upload.txt')
    const other = path.join(root, 'other.txt')
    const resources = path.join(root, 'skill-resources')
    fs.mkdirSync(resources)
    fs.writeFileSync(upload, '上传附件内容')
    fs.writeFileSync(other, '其他工作区内容')
    fs.writeFileSync(path.join(resources, 'guide.md'), '技能资源')
    const context = { workspace: root, roots: [root], readFiles: [upload], readResourceRoots: [resources], allowShell: false }
    await expect(executeLocalTool('read_file', { path: upload }, context)).resolves.toBe('上传附件内容')
    await expect(executeLocalTool('read_file', { path: path.join(resources, 'guide.md') }, context)).resolves.toBe('技能资源')
    await expect(executeLocalTool('read_file', { path: other }, context)).rejects.toThrow('默认仅读取用户上传')
    await expect(executeLocalTool('list_files', { path: root }, context)).rejects.toThrow('默认仅读取用户上传')
  })
})

describe('image extraction pipeline', () => {
  it('recognizes common photo formats and parses embedded OCR output', () => {
    expect(isImageAttachment('photo.HEIC')).toBe(true)
    expect(isImageAttachment('document.pdf')).toBe(false)
    expect(parseVisionOcrText(JSON.stringify({ text: '识别出的文字', pages: [] }))).toBe('识别出的文字')
    expect(parseVisionOcrText(JSON.stringify({ text: '', pages: [{ text: '第一页' }, { text: '第二页' }] }))).toBe('第一页\n\n第二页')
  })

  it('uses OCR first without invoking the vision model when text is available', async () => {
    const vision = vi.fn().mockResolvedValue('视觉内容')
    const result = await extractImageContent('photo.png', { ocr: async () => 'OCR 文字', vision })
    expect(result).toEqual({ text: 'OCR 文字', method: 'ocr' })
    expect(vision).not.toHaveBeenCalled()
  })

  it('falls back to vision for empty or failed OCR and returns content for the prompt', async () => {
    const onFallback = vi.fn()
    const empty = await extractImageContent('photo.png', { ocr: async () => '', vision: async () => '图片中的关键内容', onFallback })
    expect(empty).toEqual({ text: '图片中的关键内容', method: 'vision' })
    const failed = await extractImageContent('photo.png', { ocr: async () => { throw new Error('OCR unavailable') }, vision: async () => '视觉兜底内容' })
    expect(failed).toEqual({ text: '视觉兜底内容', method: 'vision' })
    expect(onFallback).toHaveBeenCalledTimes(1)
  })

  it('resizes images for the vision fallback without relying on macOS utilities', async () => {
    const canvas = createCanvas(3000, 1000)
    const context = canvas.getContext('2d')
    context.fillStyle = '#6d5fd3'
    context.fillRect(0, 0, 3000, 1000)
    const target = path.join(root, 'large-image.png')
    fs.writeFileSync(target, canvas.toBuffer('image/png'))
    const describeImage = vi.fn().mockResolvedValue('图片中的文字和图表')
    const model = { describeImage } as unknown as ModelClient
    await expect(visionImage(target, model)).resolves.toBe('图片中的文字和图表')
    const [image, prompt] = describeImage.mock.calls[0]
    expect(image.mimeType).toBe('image/jpeg')
    expect(prompt).toContain('逐字提取')
    const resized = await loadImage(Buffer.from(image.data, 'base64'))
    expect(resized.width).toBe(2048)
    expect(resized.height).toBe(683)
  })

  it('returns a readable warning when neither extractor can understand the image', async () => {
    const result = await extractImageContent('broken.png', { ocr: async () => { throw new Error('bad image') }, vision: async () => { throw new Error('vision unsupported') } })
    expect(result.method).toBe('none')
    expect(result.text).toBe('')
    expect(result.warning).toContain('视觉解析失败')
  })
})
