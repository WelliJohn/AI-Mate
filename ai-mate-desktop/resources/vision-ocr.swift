/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

import Foundation
import AppKit
import Vision
import PDFKit

struct PageResult: Codable {
  let page: Int
  let text: String
}

struct OcrOutput: Codable {
  let engine: String
  let local: Bool
  let pages: [PageResult]
  let text: String
}

enum OcrError: LocalizedError {
  case invalidArguments(String)
  case unreadableInput(String)
  case invalidPage(Int)
  case renderingFailed(Int)

  var errorDescription: String? {
    switch self {
    case .invalidArguments(let message): return message
    case .unreadableInput(let path): return "无法读取待识别文件：\(path)"
    case .invalidPage(let page): return "PDF 页码无效：\(page)"
    case .renderingFailed(let page): return "无法渲染第 \(page) 页"
    }
  }
}

func parseArguments() throws -> (input: String, pages: [Int]) {
  var input: String?
  var pages: [Int] = []
  var index = 1
  while index < CommandLine.arguments.count {
    let argument = CommandLine.arguments[index]
    switch argument {
    case "--input":
      index += 1
      guard index < CommandLine.arguments.count else { throw OcrError.invalidArguments("--input 缺少文件路径") }
      input = CommandLine.arguments[index]
    case "--page":
      index += 1
      guard index < CommandLine.arguments.count, let page = Int(CommandLine.arguments[index]), page > 0 else {
        throw OcrError.invalidArguments("--page 必须是从 1 开始的整数")
      }
      pages.append(page)
    default:
      throw OcrError.invalidArguments("不支持的参数：\(argument)")
    }
    index += 1
  }
  guard let input, !input.isEmpty else { throw OcrError.invalidArguments("用法：vision-ocr --input <图片或PDF> [--page N]") }
  if pages.count > 20 { throw OcrError.invalidArguments("单次最多识别 20 页") }
  return (input, pages)
}

func recognizeText(image: CGImage) throws -> String {
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = true
  request.minimumTextHeight = 0
  if #available(macOS 13.0, *) {
    if let supported = try? VNRecognizeTextRequest.supportedRecognitionLanguages(for: .accurate, revision: VNRecognizeTextRequestRevision3) {
      let languages = ["zh-Hans", "en-US"].filter { supported.contains($0) }
      if languages.count == 2 { request.recognitionLanguages = languages }
    }
  } else {
    request.recognitionLanguages = ["zh-Hans", "en-US"]
  }
  let handler = VNImageRequestHandler(cgImage: image, options: [:])
  try handler.perform([request])
  let observations = (request.results ?? []).sorted { first, second in
    if abs(first.boundingBox.minY - second.boundingBox.minY) > 0.015 { return first.boundingBox.minY > second.boundingBox.minY }
    return first.boundingBox.minX < second.boundingBox.minX
  }
  return observations.compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
}

func cgImage(from image: NSImage) -> CGImage? {
  var proposed = NSRect.zero
  return image.cgImage(forProposedRect: &proposed, context: nil, hints: nil)
}

func loadImages(input: String, selectedPages: [Int]) throws -> [(page: Int, image: CGImage)] {
  let url = URL(fileURLWithPath: input)
  if url.pathExtension.lowercased() == "pdf" {
    guard let document = PDFDocument(url: url) else { throw OcrError.unreadableInput(input) }
    let defaultPages = document.pageCount > 0 ? Array(1...min(document.pageCount, 20)) : []
    let pages = selectedPages.isEmpty ? defaultPages : selectedPages
    return try pages.map { number in
      guard number >= 1, number <= document.pageCount else { throw OcrError.invalidPage(number) }
      guard let page = document.page(at: number - 1) else { throw OcrError.invalidPage(number) }
      let bounds = page.bounds(for: .mediaBox)
      let size = NSSize(width: max(1, bounds.width * 2.5), height: max(1, bounds.height * 2.5))
      guard let image = cgImage(from: page.thumbnail(of: size, for: .mediaBox)) else { throw OcrError.renderingFailed(number) }
      return (number, image)
    }
  }
  if !selectedPages.isEmpty && selectedPages != [1] { throw OcrError.invalidArguments("图片仅支持 --page 1") }
  guard let image = NSImage(contentsOf: url).flatMap(cgImage) else { throw OcrError.unreadableInput(input) }
  return [(1, image)]
}

do {
  let arguments = try parseArguments()
  let images = try loadImages(input: arguments.input, selectedPages: arguments.pages)
  let pages = try images.map { item in
    PageResult(page: item.page, text: try autoreleasepool { try recognizeText(image: item.image) })
  }
  let output = OcrOutput(engine: "macOS Vision", local: true, pages: pages, text: pages.map(\.text).joined(separator: "\n\n"))
  FileHandle.standardOutput.write(try JSONEncoder().encode(output))
  FileHandle.standardOutput.write(Data("\n".utf8))
} catch {
  FileHandle.standardError.write(Data("OCR 失败：\(error.localizedDescription)\n".utf8))
  exit(1)
}
