#!/bin/bash
# AI Mate macOS Gatekeeper 解封工具（双击即可运行）
#
# 背景：本应用采用 ad-hoc 签名、未做 Apple 公证。通过浏览器下载的 App 会被
# 打上 com.apple.quarantine 隔离标记，新版 macOS 因此提示“已损坏，无法打开”。
# 本脚本移除该隔离标记并重新做本地签名，让 App 可以正常启动。
# 仅操作 /Applications 与当前用户目录下的 AI Mate，不触碰其他应用。
# 兼容 macOS 自带 bash 3.2，不使用 mapfile 等高版本语法。

set -u

echo "================================================"
echo "  AI Mate · macOS Gatekeeper 解封工具"
echo "================================================"
echo

# 收集所有需要处理的副本（含浏览器重复下载产生的“AI Mate 2.app”）。
APPS=()
for dir in "/Applications" "$HOME/Applications" "$HOME/Downloads"; do
  [ -d "$dir" ] || continue
  while IFS= read -r app; do
    [ -n "$app" ] && APPS+=("$app")
  done < <(find "$dir" -maxdepth 2 -name "AI Mate*.app" -type d 2>/dev/null)
done

if [ "${#APPS[@]}" -eq 0 ]; then
  echo "未找到 AI Mate.app。"
  echo "请先把 AI Mate 拖入「应用程序」文件夹，再重新运行本工具。"
  echo
  read -r -p "按回车键关闭窗口…" _
  exit 1
fi

for app in "${APPS[@]}"; do
  echo "处理：$app"
  # 1. 移除下载隔离标记（“已损坏”提示的直接原因）。
  if xattr -dr com.apple.quarantine "$app" 2>/dev/null; then
    echo "  ✓ 已移除隔离标记"
  fi
  # 2. 强制重新做 ad-hoc 签名，修复“code has no resources but signature indicates…”。
  if codesign --force --deep --sign - "$app" >/dev/null 2>&1; then
    echo "  ✓ 已重新本地签名"
  fi
  # 3. 校验结果。
  if codesign --verify --deep --strict "$app" >/dev/null 2>&1; then
    echo "  ✓ 签名校验通过"
  else
    echo "  ! 签名校验仍有警告，通常不影响使用；若无法启动请联系作者"
  fi
  echo
done

echo "全部完成，现在可以从「应用程序」或启动台打开 AI Mate。"
echo "如果仍提示无法打开：系统设置 → 隐私与安全性 → 底部点击「仍要打开」。"
echo
read -r -p "按回车键关闭窗口…" _
