#!/usr/bin/env bash
# 把发布阶段信号写入 release-status 分支，便于在无法访问 Actions API 的私有仓库中
# 经 git 读取 CI 进度。用法：
#   bash scripts/publish-status.sh <阶段> [状态文件]
# 阶段例如 heartbeat / done，状态文件可选（done 时附带完整校验清单）。
set -euo pipefail

STAGE="${1:-heartbeat}"
STATUS_FILE="${2:-}"
PLATFORM="${AIMATE_RELEASE_PLATFORM:-unknown}"
TAG="${GITHUB_REF_NAME:-unknown}"
WORK="$(mktemp -d)"
AUTH_URL="https://x-access-token:${GITHUB_TOKEN}@${GITHUB_SERVER_URL#https://}/${GITHUB_REPOSITORY}.git"

git clone --branch release-status --single-branch "$AUTH_URL" "$WORK/repo" 2>/dev/null || {
  git clone "$AUTH_URL" "$WORK/repo"
  cd "$WORK/repo"
  git checkout --orphan release-status
  git rm -rf --cached . >/dev/null 2>&1 || true
  cd - >/dev/null
}
cd "$WORK/repo"
git checkout release-status 2>/dev/null || git checkout -b release-status
git config user.name "release-bot"
git config user.email "release-bot@users.noreply.github.com"
mkdir -p release-status

OUT="release-status/${TAG}-${PLATFORM}.md"
if [ "$STAGE" = "done" ] && [ -n "$STATUS_FILE" ] && [ -f "$STATUS_FILE" ]; then
  cp "$STATUS_FILE" "$OUT"
else
  {
    echo "# Release ${TAG}（${PLATFORM}）"
    echo
    echo "- 阶段: ${STAGE}"
    echo "- 时间(UTC): $(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "- 运行: ${GITHUB_RUN_ID:-?} / attempt ${GITHUB_RUN_ATTEMPT:-?}"
    if [ "$STAGE" = "failed" ]; then
      echo "- 结果: 失败"
      echo "- 失败步骤: ${FAILED_STEP:-未知}"
      echo "- 详情见 Actions 运行 ${GITHUB_SERVER_URL:-}/${GITHUB_REPOSITORY:-}/actions/runs/${GITHUB_RUN_ID:-}"
    fi
  } > "$OUT"
fi

git add "$OUT"
git commit -m "release(${PLATFORM}): ${STAGE} for ${TAG}" || true
git push origin release-status
rm -rf "$WORK"
