#!/usr/bin/env node
/**
 * 确保 GitHub Release 在 electron-builder 运行前就以【正式发布（draft:false）】状态存在。
 *
 * 背景：electron-builder 的 GitHubPublisher 只复用或创建 release，但一旦复用了历史遗留的
 * draft release，就永远不会把它转正——而 draft 对未认证用户 404，表现为“Release 不存在”。
 * 本脚本在构建前显式保证存在一个与当前 tag 关联、draft=false 的正式 release：
 *   1. 列出所有与本 tag 同名的 release（含 draft）；
 *   2. 若已有正式 release，直接复用；
 *   3. 若只有 draft，把第一个 draft 转正（draft=false），并删除其余重复 draft；
 *   4. 一个都没有则创建正式 release。
 *
 * 仅在 GitHub Actions（tag push）中由工作流调用，依赖内置 GITHUB_TOKEN（contents:write）。
 */
import { execFileSync } from 'node:child_process'

function gh(method, path, body) {
  const args = ['-sS', '-X', method, '-H', 'Authorization: Bearer ' + process.env.GH_TOKEN,
    '-H', 'Accept: application/vnd.github+json',
    `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${path}`]
  if (body !== undefined) {
    args.push('-d', JSON.stringify(body))
  }
  return JSON.parse(execFileSync('curl', args, { encoding: 'utf8' }))
}

const tag = process.env.GITHUB_REF_NAME
if (!tag) {
  console.log('非 tag 触发（GITHUB_REF_NAME 为空），跳过 release 预创建。')
  process.exit(0)
}
if (!process.env.GH_TOKEN) {
  console.error('缺少 GH_TOKEN，无法确保 release 存在。')
  process.exit(1)
}

const releases = gh('GET', '/releases?per_page=100')
if (!Array.isArray(releases)) {
  console.error('获取 release 列表失败：', releases)
  process.exit(1)
}
const matching = releases.filter((r) => r.tag_name === tag)
const published = matching.find((r) => !r.draft)

if (published) {
  console.log(`已存在正式 release id=${published.id}（tag=${tag}），直接复用。`)
  process.exit(0)
}

if (matching.length > 0) {
  // 只有 draft：把第一个转正，删除其余重复 draft。
  const [first, ...rest] = matching
  const turned = gh('PATCH', `/releases/${first.id}`, { draft: false })
  console.log(`已将 draft release id=${first.id} 转正为正式发布。`)
  for (const dup of rest) {
    gh('DELETE', `/releases/${dup.id}`)
    console.log(`删除重复 draft release id=${dup.id}。`)
  }
  if (turned.draft === false) process.exit(0)
  console.error('转正后 release 仍为 draft，异常终止。')
  process.exit(1)
}

// 不存在任何同名 release：创建正式 release。
const created = gh('POST', '/releases', {
  tag_name: tag,
  name: tag.replace(/^v/, ''),
  draft: false,
  prerelease: false,
  body: 'AI Mate ' + tag.replace(/^v/, '') + ' — 直连优先的双平台（macOS + Windows）本地 AI 工作台。',
})
if (created && created.id && created.draft === false) {
  console.log(`已创建正式 release id=${created.id}（tag=${tag}），electron-builder 将复用它上传资产。`)
  process.exit(0)
}
console.error('创建正式 release 失败：', created)
process.exit(1)
