import { isValidElement, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { BrainCircuit, Check, ChevronDown, ChevronRight, Copy, Download, LoaderCircle } from 'lucide-react'

export function tableToMarkdown(rows: string[][]): string {
  if (!rows.length) return ''
  return rows.map((row, index) => `| ${row.join(' | ')} |${index === 0 ? `\n| ${row.map(() => '---').join(' | ')} |` : ''}`).join('\n')
}

export function tableToCsv(rows: string[][]): string {
  return rows.map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(',')).join('\r\n')
}

export function extensionForLanguage(language: string): string {
  const extensions: Record<string, string> = { javascript: 'js', js: 'js', typescript: 'ts', ts: 'ts', python: 'py', py: 'py', shell: 'sh', bash: 'sh', zsh: 'sh', json: 'json', html: 'html', css: 'css', markdown: 'md', md: 'md', yaml: 'yml', yml: 'yml', xml: 'xml', sql: 'sql', java: 'java', go: 'go', rust: 'rs', cpp: 'cpp', c: 'c' }
  return extensions[language.toLowerCase()] || 'txt'
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    const copied = document.execCommand('copy')
    textarea.remove()
    if (!copied) throw new Error('复制失败')
  }
}

function downloadText(filename: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

function RichBlockActions({ label, getText, onDownload }: { label: string; getText: () => string; onDownload: () => void }) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const copy = async () => {
    try {
      await copyText(getText())
      setCopyState('copied')
    } catch {
      setCopyState('failed')
    }
    window.setTimeout(() => setCopyState('idle'), 1800)
  }
  return <div className="rich-block-actions"><button aria-label={`复制${label}`} title={`复制${label}`} onClick={() => void copy()}>{copyState === 'copied' ? <Check size={12} /> : <Copy size={12} />}<span>{copyState === 'copied' ? '已复制' : copyState === 'failed' ? '复制失败' : '复制'}</span></button><button aria-label={`下载${label}`} title={`下载${label}`} onClick={onDownload}><Download size={12} /><span>下载</span></button></div>
}

function TableBlock({ children }: { children?: ReactNode }) {
  const wrapper = useRef<HTMLDivElement>(null)
  const rows = () => Array.from(wrapper.current?.querySelectorAll('tr') || []).map((row) => Array.from(row.children).map((cell) => cell.textContent?.trim() || ''))
  return <div className="rich-block table-block"><div className="rich-block-toolbar"><span>表格</span><RichBlockActions label="表格" getText={() => tableToMarkdown(rows())} onDownload={() => downloadText(`table-${Date.now()}.csv`, `\ufeff${tableToCsv(rows())}`, 'text/csv;charset=utf-8')} /></div><div className="table-wrapper" ref={wrapper}><table>{children}</table></div></div>
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const pre = useRef<HTMLPreElement>(null)
  const child = Array.isArray(children) ? children[0] : children
  const className = isValidElement<{ className?: string }>(child) ? child.props.className || '' : ''
  const language = className.match(/language-([\w-]+)/)?.[1] || ''
  return <div className="rich-block code-rich-block"><div className="rich-block-toolbar"><span>{language || '代码'}</span><RichBlockActions label="代码" getText={() => pre.current?.textContent || ''} onDownload={() => downloadText(`code-${Date.now()}.${extensionForLanguage(language)}`, pre.current?.textContent || '', 'text/plain;charset=utf-8')} /></div><pre className="code-block" ref={pre}>{children}</pre></div>
}

export function MessageContent({ content, reasoning, streaming = false }: { content: string; reasoning?: string; streaming?: boolean }) {
  return <>{reasoning && <ReasoningBlock reasoning={reasoning} streaming={streaming} />}<div className="message-content markdown-body"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{
    a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
    table: ({ children }) => <TableBlock>{children}</TableBlock>,
    pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
    code: ({ children, className }) => <code className={className || 'inline-code'}>{children}</code>,
  }}>{content}</ReactMarkdown>{streaming && <span className="streaming-caret" />}</div></>
}

function ReasoningBlock({ reasoning, streaming }: { reasoning: string; streaming: boolean }) {
  const [expanded, setExpanded] = useState(false)
  return <section className="reasoning-block"><button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}<BrainCircuit size={14} /><strong>思考与查询过程</strong>{streaming ? <LoaderCircle size={12} className="spin" /> : <span>{reasoning.length} 字</span>}</button>{expanded && <div className="reasoning-content">{reasoning}</div>}</section>
}
