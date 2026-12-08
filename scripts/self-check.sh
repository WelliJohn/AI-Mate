#!/usr/bin/env bash

# Copyright (c) 2026 AI Mate
# Author: wellijohn1991@gmail.com
#
# Licensed under the Apache License, Version 2.0.
# For commercial licensing, contact: wellijohn1991@gmail.com
# Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
# 社区开源版一键自检：可选模型网关单测 + 客户端单元测试。
# 设计为在最小环境（JDK11+Maven、Node22）下运行，不依赖数据库或外部服务。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "==> [1/2] 模型网关 ai-mate-server 单元测试"
(cd ai-mate-server && mvn -o test 2>/dev/null || mvn test)

echo "==> [2/2] macOS 客户端单元测试（Provider 注册表 / 直连链路 / Agent / 工具）"
(cd ai-mate-desktop && npm run test)

echo "==> 自检完成"
