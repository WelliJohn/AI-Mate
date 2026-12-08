#!/usr/bin/env bash
#
# 录制 AI Mate 场景演示并压缩成适合放入 README 的 GIF。
#
# 用法：
#   1. 先启动并登录好 AI Mate，打开「智能办公」空会话页；
#   2. 运行本脚本，它会在 3 秒后开始录制当前屏幕；
#   3. 录制期间完成一遍完整流程（建议 40~60 秒）：
#        空会话页点击「做一份专业工作周报」卡片
#        → 输入框自动填入任务并切到均衡模式
#        → 发送，等待 Agent 调用工具、流式输出
#        → 结果文件出现，点击打开 Word/PDF
#   4. 回到终端按 Enter 停止；
#   5. 产物输出到 docs/assets/demo-scenario.gif。
#
# 依赖：ffmpeg（已在本机 /opt/homebrew/bin/ffmpeg）。
# macOS 屏幕录制需要在「系统设置 → 隐私与安全性 → 屏幕录制」里授权终端。
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${ROOT_DIR}/../docs/assets"
RAW="${OUT_DIR}/demo-scenario.raw.mov"
PALETTE="${OUT_DIR}/demo-scenario.palette.png"
GIF="${OUT_DIR}/demo-scenario.gif"

mkdir -p "${OUT_DIR}"

echo "3 秒后开始录制，录制结束后回到本窗口按 Enter 停止。"
sleep 3

# -g 捕获整个桌面；有多显示器时可先用 ffmpeg -f avfoundation -list_devices true -i "" 查看设备号。
ffmpeg -hide_banner -loglevel warning -f avfoundation -capture_cursor 1 -framerate 30 -i "1:none" "${RAW}" &
RECORDER_PID=$!

read -r _
kill -INT "${RECORDER_PID}" 2>/dev/null || true
wait "${RECORDER_PID}" 2>/dev/null || true

if [[ ! -s "${RAW}" ]]; then
  echo "未捕获到录屏内容，请检查屏幕录制权限后重试。" >&2
  exit 1
fi

# 目标宽度 960（README 正文宽度约 820，留出 @2x 清晰度），保持比例，15fps，两遍调色板保证颜色干净。
WIDTH=960
FPS=15
ffmpeg -hide_banner -loglevel warning -i "${RAW}" \
  -vf "fps=${FPS},scale=${WIDTH}:-1:flags=lanczos,palettegen=stats_mode=diff" "${PALETTE}"
ffmpeg -hide_banner -loglevel warning -i "${RAW}" -i "${PALETTE}" \
  -lavfi "fps=${FPS},scale=${WIDTH}:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" \
  "${GIF}"

SIZE="$(du -h "${GIF}" | cut -f1)"
echo "完成：${GIF}（${SIZE}）"
echo "如体积超过 8MB，可把 WIDTH 降到 800 或 FPS 降到 12 重跑。"
