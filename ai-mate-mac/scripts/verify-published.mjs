#!/usr/bin/env node
/**
 * 发布后校验：用 GITHUB_TOKEN 列出当前 tag 对应 Release 的全部资产，校验关键安装包与
 * 自动更新支撑文件是否齐全，把结果写成 Markdown 清单到指定输出文件，供工作流回写到
 * release-status 分支（本地可经 git 读取，规避私有仓库匿名 API 404）。
 *
 * 用法：node scripts/verify-published.mjs <输出文件路径>
 * 退出码：关键资产缺失时为 1，便于工作流标记失败。
 */
import fs from 'node:fs'

const api = `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}`
// 内置 GITHUB_REF_NAME 无法被 env: 覆盖，dispatch 在 main 上运行时会误读为 "main"，
// 统一以自定义 AIMATE_RELEASE_TAG 为准，GITHUB_REF_NAME 仅作兜底。
const tag = process.env.AIMATE_RELEASE_TAG || process.env.GITHUB_REF_NAME
const output = process.argv[2]

if (!tag || !process.env.GH_TOKEN) {
  console.error('缺少 GITHUB_REF_NAME 或 GH_TOKEN，无法校验发布结果。')
  process.exit(1)
}

async function github(pathname) {
  const response = await fetch(`${api}${pathname}`, {
    headers: {
      Authorization: `Bearer ${process.env.GH_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'ai-mate-release-bot',
    },
  })
  if (!response.ok) throw new Error(`GET ${pathname} -> HTTP ${response.status}`)
  return response.json()
}

const release = await github(`/releases/tags/${encodeURIComponent(tag)}`)
const assets = release.assets ?? []
const names = assets.map((asset) => asset.name).sort()

// 按当前运行平台分别校验，避免 mac 工作流因 Windows 资产尚未上传而误判失败。
const platform = process.env.AIMATE_RELEASE_PLATFORM === 'windows' ? 'windows' : 'mac'
const requiredByPlatform = {
  mac: ['AI-Mate-1.0.0-arm64.dmg', 'AI-Mate-1.0.0-x64.dmg', 'latest-mac.yml'],
  windows: ['AI-Mate-Setup-1.0.0-arm64.exe', 'AI-Mate-Setup-1.0.0-x64.exe', 'AI-Mate-Portable-1.0.0-x64.exe', 'latest.yml'],
}
// 版本号以 tag（去掉 v 前缀）动态生成，兼容后续版本。
const version = tag.replace(/^v/, '')
const required = requiredByPlatform[platform].map((name) => name.replace('1.0.0', version))
const missing = required.filter((name) => !names.includes(name))
const staleWorkbuddy = names.filter((name) => /workbuddy/i.test(name))

// 自动更新清单必须同时覆盖双架构，否则另一架构用户的应用内更新会静默失效。
const manifestName = platform === 'mac' ? 'latest-mac.yml' : 'latest.yml'
const manifestAsset = assets.find((asset) => asset.name === manifestName)
let manifestProblems = []
if (manifestAsset) {
  // 私有仓库的资产不能用 browser_download_url 直接下载（即使带 token 也会 404/重定向失败），
  // 必须走 assets API 并显式声明 Accept: application/octet-stream 才能拿到二进制内容。
  const manifestResponse = await fetch(manifestAsset.url, {
    headers: {
      Authorization: `Bearer ${process.env.GH_TOKEN}`,
      Accept: 'application/octet-stream',
      'User-Agent': 'ai-mate-release-bot',
    },
  })
  if (!manifestResponse.ok) {
    manifestProblems.push(`${manifestName} 下载失败 HTTP ${manifestResponse.status}`)
  } else {
    const text = await manifestResponse.text()
    const archInManifest = (arch) => text.includes(`-${arch}.`) || text.includes(`-${arch}-`)
    if (!archInManifest('arm64')) manifestProblems.push(`${manifestName} 缺少 arm64 条目`)
    if (!archInManifest('x64')) manifestProblems.push(`${manifestName} 缺少 x64 条目`)
    if (!text.includes(`version: ${version}`)) manifestProblems.push(`${manifestName} 版本号不是 ${version}`)
  }
} else {
  manifestProblems.push(`${manifestName} 资产不存在`)
}

const lines = [
  `# Release ${tag} 发布校验（${platform}）`,
  '',
  `- release id: ${release.id}`,
  `- 平台: ${platform}`,
  `- draft: ${release.draft}`,
  `- prerelease: ${release.prerelease}`,
  `- 资产总数: ${names.length}`,
  `- 校验时间(UTC): ${new Date().toISOString()}`,
  '',
  '## 资产清单',
  '',
  ...names.map((name) => {
    const asset = assets.find((item) => item.name === name)
    return `- ${name} (${Math.round(asset.size / 1048576)} MB, ${asset.state})`
  }),
  '',
  '## 校验结论',
  '',
  `- 关键资产缺失: ${missing.length ? missing.join(', ') : '无'}`,
  `- 自动更新清单: ${manifestProblems.length ? manifestProblems.join('；') : '双架构条目齐全，版本号正确'}`,
  `- workbuddy 残留: ${staleWorkbuddy.length ? staleWorkbuddy.join(', ') : '无'}`,
  '',
]

if (output) {
  fs.mkdirSync(output.slice(0, output.lastIndexOf('/')), { recursive: true })
  fs.writeFileSync(output, lines.join('\n'))
}
console.log(lines.join('\n'))

if (missing.length || manifestProblems.length || staleWorkbuddy.length || release.draft) {
  process.exit(1)
}

// 未签名预览版必须保持 prerelease=true，避免预览构建被当作稳定正式版分发。
// 接入正式代码签名后移除工作流里的 AIMATE_UNSIGNED_PREVIEW，该校验自动回到正式版口径。
const expectPrerelease = process.env.AIMATE_UNSIGNED_PREVIEW === '1'
if (Boolean(release.prerelease) !== expectPrerelease) {
  console.error(
    `PRERELEASE_MISMATCH: AIMATE_UNSIGNED_PREVIEW=${expectPrerelease ? '1' : '0'} ` +
      `但 release.prerelease=${release.prerelease}`,
  )
  process.exit(1)
}
