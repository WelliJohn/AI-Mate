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
 * 使用 Node 内置 fetch（Node 18+），不依赖 curl，跨 macOS/Windows 一致。
 */

const api = `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}`

async function request(method, path, body) {
  const response = await fetch(`${api}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.GH_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'ai-mate-release-bot',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (response.status === 204) return null
  const text = await response.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = { raw: text }
  }
  if (!response.ok) {
    throw new Error(`${method} ${path} -> HTTP ${response.status}: ${text.slice(0, 300)}`)
  }
  return data
}

async function main() {
  // 注意：内置 GITHUB_REF_NAME 无法被工作流 env: 覆盖，workflow_dispatch 在 main 上运行时
  // 会读到 "main" 而非目标 tag。统一以自定义 AIMATE_RELEASE_TAG 为准，GITHUB_REF_NAME 兜底。
  const tag = process.env.AIMATE_RELEASE_TAG || process.env.GITHUB_REF_NAME
  if (!tag) {
    console.log('非 tag 触发（AIMATE_RELEASE_TAG / GITHUB_REF_NAME 均为空），跳过 release 预创建。')
    return
  }
  if (!/^v\d+\.\d+\.\d+/.test(tag)) {
    console.log(`目标引用 ${tag} 不是版本 tag，跳过 release 预创建。`)
    return
  }
  if (!process.env.GH_TOKEN) {
    throw new Error('缺少 GH_TOKEN，无法确保 release 存在。')
  }

  const releases = await request('GET', '/releases?per_page=100')
  if (!Array.isArray(releases)) {
    throw new Error(`获取 release 列表失败：${JSON.stringify(releases).slice(0, 300)}`)
  }
  const matching = releases.filter((r) => r.tag_name === tag)
  const published = matching.find((r) => !r.draft)

  if (published) {
    console.log(`已存在正式 release id=${published.id}（tag=${tag}），直接复用。`)
    return
  }

  if (matching.length > 0) {
    // 只有 draft：把第一个转正，删除其余重复 draft。
    const [first, ...rest] = matching
    const turned = await request('PATCH', `/releases/${first.id}`, { draft: false })
    console.log(`已将 draft release id=${first.id} 转正为正式发布（draft=${turned.draft}）。`)
    for (const dup of rest) {
      await request('DELETE', `/releases/${dup.id}`)
      console.log(`删除重复 draft release id=${dup.id}。`)
    }
    if (turned.draft !== false) {
      throw new Error('转正后 release 仍为 draft，异常终止。')
    }
    return
  }

  // 不存在任何同名 release：创建正式 release。
  const version = tag.replace(/^v/, '')
  const created = await request('POST', '/releases', {
    tag_name: tag,
    name: version,
    draft: false,
    prerelease: false,
    body: `AI Mate ${version} — 直连优先的双平台（macOS + Windows）本地 AI 工作台。`,
  })
  if (!created.id || created.draft !== false) {
    throw new Error(`创建正式 release 失败：${JSON.stringify(created).slice(0, 300)}`)
  }
  console.log(`已创建正式 release id=${created.id}（tag=${tag}），electron-builder 将复用它上传资产。`)
}

main().catch((error) => {
  console.error('ENSURE_RELEASE_FAILED:', error.message)
  process.exit(1)
})
