#!/usr/bin/env bash
#
# Copyright (c) 2026 AI Mate
# Author: wellijohn1991@gmail.com
#
# Licensed under the Apache License, Version 2.0.
# For commercial licensing, contact: wellijohn1991@gmail.com
# Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
#
# 构建随包分发的 macOS Vision OCR 助手（通用二进制）。
#
# 背景：release 同时发布 arm64 与 x64 安装包，若 resources/vision-ocr 只包含
# arm64 切片，Intel Mac 上本机 OCR 会因「Bad CPU type」直接失败。此脚本从同一份
# Swift 源码分别编译 arm64 / x86_64，再用 lipo 合成 universal binary。
#
# 最低系统版本与 Electron 45 对齐（macOS 13.0）。x86_64 切片低于 13.0 时，
# Command Line Tools 缺少 x86_64 的 Swift 兼容库，链接会失败。
#
# 用法：
#   bash scripts/build-vision-ocr.sh
#   VISION_OCR_MIN_MACOS=14.0 bash scripts/build-vision-ocr.sh

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SOURCE="$ROOT/resources/vision-ocr.swift"
OUTPUT="$ROOT/resources/vision-ocr"
MIN_MACOS="${VISION_OCR_MIN_MACOS:-13.0}"

if ! command -v swiftc >/dev/null 2>&1; then
  echo "未找到 swiftc：请先安装 Xcode Command Line Tools（xcode-select --install）" >&2
  exit 1
fi

if [[ ! -f "$SOURCE" ]]; then
  echo "找不到 Swift 源码：$SOURCE" >&2
  exit 1
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "编译 arm64 (macOS $MIN_MACOS)…"
swiftc -O -target "arm64-apple-macosx$MIN_MACOS" "$SOURCE" -o "$TMP/vision-ocr-arm64"

echo "编译 x86_64 (macOS $MIN_MACOS)…"
swiftc -O -target "x86_64-apple-macosx$MIN_MACOS" "$SOURCE" -o "$TMP/vision-ocr-x64"

echo "合成通用二进制…"
lipo -create "$TMP/vision-ocr-arm64" "$TMP/vision-ocr-x64" -output "$OUTPUT"
chmod +x "$OUTPUT"
lipo -info "$OUTPUT"
