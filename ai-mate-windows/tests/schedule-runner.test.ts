import { describe, expect, it } from 'vitest'
import { buildScheduledPrompt, completedScheduledResult } from '../src/main/services/schedule-runner'
import type { Attachment } from '../src/shared/types'

const document: Attachment = { id: 'file-1', name: 'AI 周报.docx', path: '/workspace/AI 周报.docx', size: 1024, extension: 'docx', createdAt: 1 }

describe('scheduled model result preparation', () => {
  it('asks the model for a deliverable result instead of execution logs', () => {
    const prompt = buildScheduledPrompt('整理今天的 AI 新闻')

    expect(prompt).toContain('整理今天的 AI 新闻')
    expect(prompt).toContain('整理后结果正文')
    expect(prompt).toContain('不要描述执行过程、工具调用')
    expect(prompt).toContain('Markdown 文本表格')
    expect(prompt).toContain('结果摘要和文件名称')
  })

  it('preserves the model text table and generated documents', () => {
    const table = '| 项目 | 结果 |\n| --- | --- |\n| AI 新闻 | 5 条 |'
    const result = completedScheduledResult(`  ${table}\n`, [document])

    expect(result.text).toBe(table)
    expect(result.attachments).toEqual([document])
  })

  it('allows a document-only email result but rejects an empty result', () => {
    expect(completedScheduledResult('', [document])).toEqual({ text: '', attachments: [document] })
    expect(() => completedScheduledResult('  ', [])).toThrow('大模型未生成可推送的文本或文档结果')
    expect(() => completedScheduledResult(undefined, undefined)).toThrow('大模型未生成可推送的文本或文档结果')
  })
})
