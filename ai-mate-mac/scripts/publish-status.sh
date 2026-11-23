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
# 步骤级 env 只透传了 GH_TOKEN（job env），这里做回退，避免 set -u 下 GITHUB_TOKEN 未绑定。
TOKEN="${GITHUB_TOKEN:-${GH_TOKEN:-}}"
if [ -z "$TOKEN" ]; then
  echo "publish-status.sh: 缺少 GITHUB_TOKEN / GH_TOKEN" >&2
  exit 1
fi
AUTH_URL="https://x-access-token:${TOKEN}@${GITHUB_SERVER_URL#https://}/${GITHUB_REPOSITORY}.git"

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

# 失败阶段且未显式给出失败步骤时，经 Actions API 反查（best-effort，失败不阻断）。
if [ "$STAGE" = "failed" ] && [ -z "${FAILED_STEP:-}" ] && [ -n "${GITHUB_RUN_ID:-}" ]; then
  FAILED_STEP="$(curl -fsS --max-time 20 \
    -H "Authorization: Bearer ${TOKEN}" \
    -H "Accept: application/vnd.github+json" \
    "${GITHUB_API_URL:-https://api.github.com}/repos/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/jobs?per_page=20" \
    2>/dev/null | python3 -c '
import sys, json
try:
    data = json.load(sys.stdin)
except Exception:
    sys.exit(0)
failed = []
for job in data.get("jobs", []):
    for step in job.get("steps", []):
        if step.get("conclusion") in ("failure", "timed_out", "action_required"):
            failed.append(step.get("name", "?"))
print(", ".join(failed))
' 2>/dev/null || true)"
fi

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
