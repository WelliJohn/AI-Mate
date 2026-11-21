/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import { ShieldAlert } from 'lucide-react'
import type { PermissionDecision, PermissionPromptRequest } from '@shared/types'
import { Modal } from './ui'
import { MessageContent } from './MessageContent'

export default function PermissionDialog({ request, onRespond }: { request: PermissionPromptRequest; onRespond: (decision: PermissionDecision) => void }) {
  const content = request.kind === 'folder' ? `请求目录：\`${request.target}\`` : request.operation
  return <Modal title={request.kind === 'folder' ? '需要文件夹授权' : '需要操作授权'} subtitle="Agent 已暂停，等待你的授权决定" wide className="permission-modal" onClose={() => onRespond('deny')}>
    <div className="permission-dialog-summary"><ShieldAlert size={20} /><div><strong>{request.kind === 'folder' ? '确认是否允许访问此目录' : '请核对完整操作内容'}</strong><p>{request.detail}</p></div></div>
    <div className="permission-markdown"><MessageContent content={content} /></div>
    <div className="permission-dialog-footer"><button className="secondary-button permission-reject" onClick={() => onRespond('deny')}>拒绝</button><div><button className="secondary-button" onClick={() => onRespond('session')}>会话内永久允许</button><button className="primary-button" onClick={() => onRespond('once')}>本次允许</button></div></div>
  </Modal>
}
