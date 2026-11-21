import fs from 'node:fs'
import path from 'node:path'
import PDFKitDocument from 'pdfkit'
import { PDFDocument } from 'pdf-lib'

interface PdfInput {
  title: string
  sections: Array<{ heading: string; content: string; bullets: string[] }>
  rows: Array<Record<string, unknown>>
}

export async function createPdf(input: PdfInput, target: string, fontScale = 1.1): Promise<void> {
  const scale = Number.isFinite(fontScale) ? Math.max(1, Math.min(1.5, fontScale)) : 1.1
  const scaledFont = (size: number) => Math.round(size * scale * 10) / 10
  const document = new PDFKitDocument({ size: 'A4', margins: { top: 105, bottom: 99, left: 79, right: 74 }, bufferPages: true, info: { Title: input.title, Author: 'AI Mate', Creator: 'AI Mate' } })
  const output = fs.createWriteStream(target)
  document.pipe(output)
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  const bundledFont = resourcesPath ? path.join(resourcesPath, 'fonts', 'NotoSerifSC-Regular.ttf') : path.resolve(__dirname, '../../../resources/fonts/NotoSerifSC-Regular.ttf')
  const windowsFonts = path.join(process.env.SystemRoot || 'C:\\Windows', 'Fonts')
  const fontCandidates: Array<{ file: string; family?: string }> = [
    { file: bundledFont },
    { file: path.join(windowsFonts, 'simsun.ttc'), family: 'SimSun' },
    { file: path.join(windowsFonts, 'msyh.ttc'), family: 'Microsoft YaHei' },
    { file: path.join(windowsFonts, 'Deng.ttf'), family: 'DengXian' },
  ]
  const songFont = fontCandidates.find((candidate) => fs.existsSync(candidate.file))
  if (!songFont) throw new Error('Windows 中文字体不可用，无法生成中文 PDF')
  document.registerFont('Song', songFont.file, songFont.family)
  document.font('Song')
  const bodyFont = 'Song'
  const headingFont = bodyFont
  const left = 79
  const width = 442
  const bottom = 742
  const ensureSpace = (height: number) => {
    if (document.y + height > bottom) document.addPage()
  }
  const addSectionHeading = (text: string) => {
    document.font(headingFont).fontSize(scaledFont(14.5))
    const height = Math.max(30, document.heightOfString(text, { width }) + 8)
    ensureSpace(height + 12)
    document.fillColor('#000000').text(text, left, document.y, { width, lineGap: scaledFont(4) })
    document.moveDown(0.45)
  }
  document.font(bodyFont).fillColor('#000000').fontSize(scaledFont(20)).text(input.title, { width, align: 'center', lineGap: scaledFont(6) })
  document.moveDown(1.4)
  for (const section of input.sections) {
    if (section.heading) addSectionHeading(section.heading)
    if (section.content) {
      for (const paragraph of section.content.split(/\n{2,}/).filter((value) => value.trim())) {
        ensureSpace(60)
        document.font(bodyFont).fillColor('#000000').fontSize(scaledFont(14.5)).text(paragraph, left, document.y, { width, lineGap: scaledFont(9), align: 'left', paragraphGap: scaledFont(10), indent: scaledFont(32) })
        document.moveDown(0.45)
      }
    }
    for (const bullet of section.bullets) {
      document.font(bodyFont).fontSize(scaledFont(14.5))
      const height = document.heightOfString(`•  ${bullet}`, { width: width - 20, lineGap: scaledFont(8) })
      ensureSpace(height + 10)
      document.fillColor('#000000').text(`•  ${bullet}`, left + 20, document.y, { width: width - 20, lineGap: scaledFont(8) })
      document.moveDown(0.25)
    }
    document.moveDown(0.5)
  }
  if (input.rows.length) {
    addSectionHeading('数据明细')
    input.rows.slice(0, 500).forEach((row, index) => {
      const content = Object.entries(row).map(([key, value]) => `${key}：${String(value)}`).join('\n')
      document.font(bodyFont).fontSize(scaledFont(10))
      const height = Math.max(34, document.heightOfString(content, { width: width - 24, lineGap: scaledFont(3) }) + 18)
      if (height > 600) {
        document.fillColor('#000000').text(content, left, document.y, { width, lineGap: scaledFont(3) })
        document.moveDown(0.6)
        return
      }
      ensureSpace(height + 8)
      const y = document.y
      document.rect(left, y, width, height).fillAndStroke(index % 2 ? '#F5F5F5' : '#FFFFFF', '#BFBFBF')
      document.fillColor('#000000').text(content, left + 12, y + 9, { width: width - 24, lineGap: scaledFont(3) })
      document.y = y + height + 8
    })
  }
  const range = document.bufferedPageRange()
  for (let index = range.start; index < range.start + range.count; index += 1) {
    document.switchToPage(index)
    if (index > range.start) {
      document.font(bodyFont).fillColor('#666666').fontSize(scaledFont(8)).text(input.title, left, 30, { width, align: 'right', lineBreak: false })
      document.strokeColor('#BFBFBF').lineWidth(0.6).moveTo(left, 51).lineTo(left + width, 51).stroke()
    }
    document.font(bodyFont).fillColor('#666666').fontSize(scaledFont(8)).text(`— ${index + 1} —`, left, 718, { width, align: 'center', lineBreak: false })
  }
  document.end()
  await new Promise<void>((resolve, reject) => {
    output.on('finish', resolve)
    output.on('error', reject)
    document.on('error', reject)
  })
}

function preparePdfOutput(target: string, sources: string[]): void {
  if (path.extname(target).toLowerCase() !== '.pdf') throw new Error('输出文件必须使用 .pdf 扩展名')
  if (sources.some((source) => path.resolve(source) === path.resolve(target))) throw new Error('输出路径不能与输入文件相同，请保留原文件')
  fs.mkdirSync(path.dirname(target), { recursive: true })
}

export async function mergePdfs(sources: string[], target: string): Promise<void> {
  if (sources.length < 2 || sources.length > 20) throw new Error('PDF 合并需要 2 至 20 个输入文件')
  preparePdfOutput(target, sources)
  const merged = await PDFDocument.create()
  for (const source of sources) {
    const document = await PDFDocument.load(await fs.promises.readFile(source))
    const pages = await merged.copyPages(document, document.getPageIndices())
    for (const page of pages) merged.addPage(page)
  }
  merged.setCreator('AI Mate')
  merged.setProducer('AI Mate')
  await fs.promises.writeFile(target, await merged.save())
}

export async function extractPdfPages(source: string, pages: number[], target: string): Promise<void> {
  if (!pages.length || pages.length > 500) throw new Error('请选择 1 至 500 个 PDF 页面')
  preparePdfOutput(target, [source])
  const document = await PDFDocument.load(await fs.promises.readFile(source))
  const pageCount = document.getPageCount()
  const indices = [...new Set(pages)].map((page) => {
    if (!Number.isInteger(page) || page < 1 || page > pageCount) throw new Error(`PDF 页码必须是 1 至 ${pageCount} 的整数`)
    return page - 1
  })
  const extracted = await PDFDocument.create()
  const copied = await extracted.copyPages(document, indices)
  for (const page of copied) extracted.addPage(page)
  extracted.setCreator('AI Mate')
  extracted.setProducer('AI Mate')
  await fs.promises.writeFile(target, await extracted.save())
}
