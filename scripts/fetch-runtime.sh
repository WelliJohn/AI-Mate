#!/usr/bin/env bash

# Copyright (c) 2026 AI Mate
# Author: wellijohn1991@gmail.com
#
# Licensed under the Apache License, Version 2.0.
# For commercial licensing, contact: wellijohn1991@gmail.com
# Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
# 拉取客户端打包所需的嵌入式 Python 运行时（不纳入 Git / 源码树，减小开源仓库体积）。
# 仅在需要 electron-builder 完整打包（含本地 OCR / 文档解析 Python 工具）时执行。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PY_VERSION="${PY_VERSION:-3.11.9}"

for client in ai-mate-mac ai-mate-windows; do
  target="$ROOT/$client/resources/python"
  if [ -d "$target/bin" ] || [ -d "$target/Scripts" ]; then
    echo "[skip] $client 嵌入式 Python 已存在：$target"
    continue
  fi
  echo "==> 准备 $client 嵌入式 Python ($PY_VERSION)"
  mkdir -p "$target"
  case "$(uname -s)" in
    Darwin)
      # macOS：优先使用 python-build-standalone（无需系统安装器）。
      url="https://github.com/indygreg/python-build-standalone/releases/download/20240415/cpython-${PY_VERSION}+20240415-$(uname -m)-apple-darwin-install_only.tar.gz"
      echo "    下载：$url"
      tmp="$(mktemp -d)"
      curl -fL "$url" -o "$tmp/python.tar.gz"
      tar -xzf "$tmp/python.tar.gz" -C "$tmp"
      rm -rf "$target" && mv "$tmp/python" "$target"
      rm -rf "$tmp"
      ;;
    Linux)
      url="https://github.com/indygreg/python-build-standalone/releases/download/20240415/cpython-${PY_VERSION}+20240415-x86_64-unknown-linux-gnu-install_only.tar.gz"
      tmp="$(mktemp -d)"
      curl -fL "$url" -o "$tmp/python.tar.gz"
      tar -xzf "$tmp/python.tar.gz" -C "$tmp"
      rm -rf "$target" && mv "$tmp/python" "$target"
      rm -rf "$tmp"
      ;;
    MINGW*|MSYS*|CYGWIN*)
      echo "    Windows 请从 https://www.python.org/downloads/ 下载 embeddable zip 解压到：$target"
      ;;
    *)
      echo "未知平台 $(uname -s)，请手动安装 Python 到 $target"
      ;;
  esac
done

echo "==> 完成。离线引擎本身（向量库/切片/BM25/RAG/降级）为纯 Node 实现，不依赖该运行时。"
