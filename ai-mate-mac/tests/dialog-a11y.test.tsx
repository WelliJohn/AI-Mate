/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ConfirmDialog } from '../src/renderer/components/ConfirmDialog'
import { Modal } from '../src/renderer/components/ui'

describe('统一确认弹窗', () => {
  it('使用 alertdialog 语义并关联标题与说明', () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog
        options={{ title: '删除这条任务记录？', message: '「周报」的对话记录将被删除。', detail: '文件不会删除。', confirmLabel: '删除记录', danger: true }}
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    )
    expect(html).toContain('role="alertdialog"')
    expect(html).toContain('aria-modal="true"')
    expect(html).toContain('aria-labelledby=')
    expect(html).toContain('aria-describedby=')
    expect(html).toContain('删除这条任务记录？')
    expect(html).toContain('文件不会删除。')
    expect(html).toContain('danger-button')
    expect(html).toContain('删除记录')
    expect(html).toContain('取消')
  })

  it('默认取消按钮获得初始焦点，降低误操作风险', () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog options={{ title: '确认操作', message: '继续吗？' }} onCancel={() => undefined} onConfirm={() => undefined} />,
    )
    expect(html).toContain('data-autofocus')
  })
})

describe('通用弹窗无障碍', () => {
  it('标题通过 aria-labelledby 关联，并提供关闭按钮', () => {
    const html = renderToStaticMarkup(
      <Modal title="编辑工作流" subtitle="保存后即可复用" onClose={() => undefined}><p>内容</p></Modal>,
    )
    expect(html).toContain('role="dialog"')
    expect(html).toContain('aria-modal="true"')
    expect(html).toContain('aria-labelledby=')
    expect(html).toContain('编辑工作流')
    expect(html).toContain('aria-label="关闭"')
  })

  it('无标题弹窗保留可读的对话框名称', () => {
    const html = renderToStaticMarkup(
      <Modal title="" onClose={() => undefined}><p>内容</p></Modal>,
    )
    expect(html).toContain('aria-label="对话框"')
  })
})
