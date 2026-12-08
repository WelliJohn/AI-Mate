#!/usr/bin/env bash

# Copyright (c) 2026 AI Mate
# Author: wellijohn1991@gmail.com
#
# Licensed under the Apache License, Version 2.0.
# For commercial licensing, contact: wellijohn1991@gmail.com
# Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
# 社区版「本地模型直连」一键启动辅助脚本。
# 作用：
#   1. 检测 Ollama 是否安装/运行，缺失则给出明确引导（不强制安装）；
#   2. 指导启动 Electron 客户端，并在「设置 → 模型服务」添加本地 Ollama provider。
# 客户端也可以直接配置云端厂商（百炼/火山/DeepSeek），无需本脚本、无需任何后台。
set -euo pipefail

echo "==> AI Mate 社区版本地模型检查"

if command -v ollama >/dev/null 2>&1; then
  echo "[OK] 检测到 Ollama：$(ollama --version 2>/dev/null || echo '已安装')"
  if curl -fsS --max-time 3 http://127.0.0.1:11434/api/version >/dev/null 2>&1; then
    echo "[OK] Ollama 服务运行中 (127.0.0.1:11434)"
    echo "     已安装模型："
    ollama list 2>/dev/null | sed 's/^/       /' || true
  else
    echo "[WARN] Ollama 已安装但服务未运行，正在尝试启动..."
    (ollama serve >/dev/null 2>&1 &) || true
    sleep 2
  fi
  echo
  echo "若尚未安装聊天模型，请执行（需联网一次，之后可完全离线）："
  echo "    ollama pull qwen2.5:7b-instruct"
else
  echo "[WARN] 未检测到 Ollama。"
  echo "       - 想用本地模型：安装 https://ollama.com/download 后重新运行本脚本"
  echo "       - 想用云端模型：无需 Ollama，直接在客户端配置百炼/火山/DeepSeek 的 API Key"
fi

echo
echo "==> 启动客户端（开发模式）"
echo "    cd ai-mate-desktop && npm ci && npm run dev"
echo "    首次打开后进入「设置 → 模型服务」，选择「本地 Ollama」或任一云端模板，"
echo "    填好 API Key 与模型名并测试连接，无需部署任何后台即可使用。"
