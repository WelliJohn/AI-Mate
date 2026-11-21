/**
 * 本地文档切片：标题/条款父块 -> 检索子块。
 *
 * 与服务端知识库的"父子切片"理念保持一致：
 * - 先按标题层级（Markdown #、##，或"第X条 / 1. / 1.1"等编号）切出带标题路径的小节；
 * - 小节内按父块窗口（parentTokens）切分，父块再切成带重叠的子块（childTokens + overlap）；
 * - 检索命中子块后，用父块全文进入 LLM 上下文，减少断章取义；
 * - 无任何标题时退化为纯递归窗口切片，headingPath 为空数组。
 */
export interface ChunkConfig {
  parentTokens: number
  childTokens: number
  overlapTokens: number
}

export const DEFAULT_CHUNK_CONFIG: ChunkConfig = {
  parentTokens: 800,
  childTokens: 220,
  overlapTokens: 40,
}

export interface RawSection {
  headingPath: string[]
  text: string
}

export interface RawChunk {
  text: string
  parentText: string
  headingPath: string[]
  ordinal: number
  tokenCount: number
}

/** 粗粒度 token 估算：中日韩字符按 1 token，连续拉丁/数字词按 1 token，标点不计。 */
export function estimateTokens(text: string): number {
  if (!text) return 0
  const cjk = (text.match(/[\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af]/g) || []).length
  const words = (text.replace(/[\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af]/g, ' ').match(/[a-z0-9][a-z0-9_.+-]*/gi) || []).length
  return cjk + words
}

const HEADING_PATTERNS: RegExp[] = [
  /^\s{0,3}#{1,6}\s+\S.*$/,          // Markdown 标题
  /^\s*第[0-9零一二三四五六七八九十百]+[章节条部分].{0,40}$/, // 第X章/节/条
  /^\s*\d+(\.\d+){0,4}[\s、.．][^\n]{1,60}$/,                 // 1 / 1.1 / 1.1.1 编号标题
]

function isHeading(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed || trimmed.length > 80) return false
  return HEADING_PATTERNS.some((pattern) => pattern.test(line))
}

function headingLevel(line: string): number {
  const markdown = line.match(/^\s{0,3}(#{1,6})\s/)
  if (markdown) return markdown[1].length
  const clause = /^\s*第[0-9零一二三四五六七八九十百]+章/.test(line)
  if (clause) return 1
  const numbered = line.match(/^\s*(\d+(?:\.\d+)*)/)
  if (numbered) return Math.min(6, numbered[1].split('.').length + 1)
  return 6
}

function cleanHeading(line: string): string {
  return line.replace(/^\s{0,3}#{1,6}\s+/, '').trim()
}

/** 按标题层级把全文切成带标题路径的小节；无标题时整体作为一个小节。 */
export function splitSections(text: string): RawSection[] {
  const lines = text.split(/\r?\n/)
  const hasHeading = lines.some((line) => isHeading(line))
  if (!hasHeading) return [{ headingPath: [], text: text.trim() }].filter((s) => s.text)

  const sections: RawSection[] = []
  const pathByLevel = new Map<number, string>()
  let buffer: string[] = []
  let currentPath: string[] = []

  const flush = () => {
    const body = buffer.join('\n').trim()
    if (body) sections.push({ headingPath: [...currentPath], text: body })
    buffer = []
  }

  for (const line of lines) {
    if (isHeading(line)) {
      flush()
      const level = headingLevel(line)
      const title = cleanHeading(line)
      // 清除更深层级，保留同级及以上路径。
      for (const key of pathByLevel.keys()) {
        if (key >= level) pathByLevel.delete(key)
      }
      pathByLevel.set(level, title)
      currentPath = [...pathByLevel.entries()].sort((a, b) => a[0] - b[0]).map(([, value]) => value)
      buffer.push(line)
    } else {
      buffer.push(line)
    }
  }
  flush()
  return sections
}

/** 按 token 窗口递归切分文本，尽量在换行/句读边界断开，支持重叠。 */
export function windowSplit(text: string, maxTokens: number, overlapTokens: number): string[] {
  const tokens = estimateTokens(text)
  if (tokens <= maxTokens) return [text]
  const pieces: string[] = []
  const paragraphs = text.split(/(\n\s*\n|\n)/)
  let current = ''
  let currentTokens = 0

  const pushCurrent = () => {
    const trimmed = current.trim()
    if (trimmed) pieces.push(trimmed)
    current = ''
    currentTokens = 0
  }

  for (const paragraph of paragraphs) {
    const paraTokens = estimateTokens(paragraph)
    if (paraTokens > maxTokens) {
      pushCurrent()
      // 超长段落按句子再切。
      const sentences = paragraph.match(/[^。！？!?；;\n]+[。！？!?；;\n]*/g) || [paragraph]
      for (const sentence of sentences) {
        const sentenceTokens = estimateTokens(sentence)
        if (currentTokens + sentenceTokens > maxTokens && current) pushCurrent()
        if (sentenceTokens > maxTokens) {
          // 硬切：按字符长度比例兜底。
          const step = Math.max(8, Math.floor(sentence.length * (maxTokens / Math.max(1, sentenceTokens))))
          for (let i = 0; i < sentence.length; i += step) {
            const hard = sentence.slice(i, i + step).trim()
            if (hard) pieces.push(hard)
          }
        } else {
          current += sentence
          currentTokens += sentenceTokens
        }
      }
    } else if (currentTokens + paraTokens > maxTokens) {
      pushCurrent()
      current = paragraph
      currentTokens = paraTokens
    } else {
      current += paragraph
      currentTokens += paraTokens
    }
  }
  pushCurrent()

  if (overlapTokens <= 0) return pieces
  // 给相邻切片加入重叠前缀，提升边界召回。
  return pieces.map((piece, index) => {
    if (index === 0) return piece
    const prev = pieces[index - 1]
    const tail = tailByTokens(prev, overlapTokens)
    return tail ? `${tail}\n${piece}` : piece
  })
}

function tailByTokens(text: string, tokens: number): string {
  const words = text.split(/\s+/)
  let accumulated = 0
  const result: string[] = []
  for (let i = words.length - 1; i >= 0; i -= 1) {
    accumulated += estimateTokens(words[i])
    result.unshift(words[i])
    if (accumulated >= tokens) break
  }
  return result.join(' ')
}

/** 将一篇文档切成父子子块（向量由向量库在写入时填充）。 */
export function chunkDocument(text: string, config: ChunkConfig = DEFAULT_CHUNK_CONFIG): Omit<RawChunk, 'ordinal'>[] {
  const sections = splitSections(text)
  const chunks: Omit<RawChunk, 'ordinal'>[] = []
  for (const section of sections) {
    const parents = windowSplit(section.text, config.parentTokens, 0)
    for (const parentText of parents) {
      const children = windowSplit(parentText, config.childTokens, config.overlapTokens)
      for (const childText of children) {
        chunks.push({
          text: childText,
          parentText,
          headingPath: section.headingPath,
          tokenCount: estimateTokens(childText),
        })
      }
    }
  }
  return chunks
}
