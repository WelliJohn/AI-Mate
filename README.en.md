<div align="center">

# ✨ AI Mate

### A local-first AI workbench that runs on your own computer

#### No login · No backend · Data never leaves your machine · One app for chat, agents, and Office automation

Download and run a local-first desktop app that bundles model chat, AI agents, native document generation, and workflow automation.
Bring your own API key and start immediately — or point it at a self-hosted gateway for team-wide control.

<br/>

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-7c3aed?style=for-the-badge&logo=apache)](./LICENSE-APACHE)
[![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon%20%7C%20Intel-000000?style=for-the-badge&logo=apple)](./ai-mate-mac)
[![Windows](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4?style=for-the-badge&logo=windows95)](./ai-mate-mac)
[![Node](https://img.shields.io/badge/Node-%E2%89%A522.12-339933?style=for-the-badge&logo=nodedotjs)](https://nodejs.org)
[![Electron](https://img.shields.io/badge/Electron-45-47848F?style=for-the-badge&logo=electron)](./ai-mate-mac)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-22c55e?style=for-the-badge)](./CONTRIBUTING.md)

[![Latest Release](https://img.shields.io/github/v/release/WelliJohn/AI-Mate?style=for-the-badge&label=Latest&color=7c3aed)](https://github.com/WelliJohn/AI-Mate/releases)
[![Total Downloads](https://img.shields.io/github/downloads/WelliJohn/AI-Mate/total?style=for-the-badge&logo=github&label=Downloads)](https://github.com/WelliJohn/AI-Mate/releases)
[![GitHub Stars](https://img.shields.io/github/stars/WelliJohn/AI-Mate?style=for-the-badge&logo=github&label=Stars&color=FFD866)](https://github.com/WelliJohn/AI-Mate/stargazers)
[![GitHub Forks](https://img.shields.io/github/forks/WelliJohn/AI-Mate?style=for-the-badge&logo=github&label=Forks)](https://github.com/WelliJohn/AI-Mate/network/members)
[![GitHub Issues](https://img.shields.io/github/issues/WelliJohn/AI-Mate?style=for-the-badge&logo=github&label=Issues&color=22c55e)](https://github.com/WelliJohn/AI-Mate/issues)

<br/>

**English** · **[中文文档](./README.md)**

<br/>

<img src="./docs/assets/workbench.png" alt="AI Mate workbench" width="820" />

<br/>

<sub>
<b>Open source · Local-first AI client and model workbench</b> ·
AI agent workspace, Word / PPT / Excel / PDF generation, workflows and scheduled tasks, MCP connections,
13 provider templates (OpenAI-compatible) · macOS + Windows · Apache 2.0
</sub>

</div>

---

## Why AI Mate?

Most AI productivity products are login-first cloud services. Your conversations, your files, and your API keys all pass through someone else's server — and you pay per seat and per credit. **AI Mate inverts that.**

| | Typical cloud AI tool | **AI Mate (this project)** |
|---|---|---|
| Account | Sign up, verify phone | ✅ **No signup — open and use** |
| Backend | Requires vendor servers | ✅ **No backend — the client runs standalone** |
| Data | Conversations and files uploaded | ✅ **Sessions, files, audit logs stay local** |
| API key | Stored in vendor account | ✅ **Stored in your OS keychain** |
| Model choice | A handful of vendor-picked models | ✅ **Any OpenAI-compatible endpoint** |
| Billing | Subscription + credits | ✅ **Your own model quota, no markup** |

> In one line: **a workspace that is actually yours — offline-capable, auditable, and forkable.**

### ⏱️ 30-second start

1. **[Download](#-download--install)** (macOS → v1.6.3, Windows → v1.5.3; no configuration needed)
2. On first launch pick a provider template → **paste your API key** → click **Test connection**
3. Click a **scenario card** in an empty session (weekly report / PPT / meeting notes / spreadsheet analysis — 12 built-in scenarios).
   The prompt and execution mode are pre-filled; send it and get real Word / PPT / Excel / PDF files back.

> No API key? Install [Ollama](https://ollama.com) and run a local model — **zero cost**, works offline.

### 🙋 Who this is for

| You are… | You get |
|---|---|
| **Privacy-conscious individual** | Conversations and files never leave your machine; keys in the OS keychain |
| **Heavy user tired of subscriptions** | Only your own model quota, no per-seat or per-credit charge |
| **Developer / forker** | Apache 2.0, extensible provider abstraction |
| **Small team** | Optional self-hosted gateway: one key, one egress, model alias governance |
| **Local-model user** | One-click Ollama integration, works offline |

---

## 📣 What's new (v1.6.3 — macOS only; Windows users stay on v1.5.3)

- 🎙️ **Meeting notes** — record from the mic (live transcription while you speak) or upload audio; automatic ASR plus two generated versions of the minutes (concise / formal). Editable, renamable, exportable to Markdown. Audio and notes stay local.
- 🗣️ **Five ASR backends** — Alibaba Bailian Qwen ASR, Volcengine Doubao, iFlytek, OpenAI-compatible / self-hosted Whisper, and local sherpa-onnx. Credentials encrypted in the OS keychain.
- 🎬 **Text-to-video** — Tongyi Wanxiang and Volcengine Ark Seedance. Async jobs polled in the background, auto-downloaded on completion.
- 🍎 **Intel Mac OCR fixed** — the bundled Vision OCR helper is now a universal binary (arm64 + x86_64); minimum macOS raised to 13 to match Electron 45. No more `Bad CPU type` on Intel.
- 🪟 **Windows/macOS polish** — microphone privacy checks before recording, platform-correct permission prompts, keychain copy, and SmartScreen guidance.
- 🪫 **Safer updates for unsigned builds** — ad-hoc / unsigned builds no longer attempt in-app installation; they check the version and open the release page instead.
- 📘 **New "Install & Help" page** — built-in Gatekeeper and SmartScreen walkthroughs, one-click copy of the quarantine-removal command.
- 🔑 **Recoverable credentials** — if keys can't be decrypted after a signing change, the app prompts for re-entry instead of blocking startup.

Full history: [CHANGELOG.md](./CHANGELOG.md)

---

## 🧩 Capabilities

### 🤖 Thirteen provider templates, one interface
Alibaba Bailian, Volcengine Ark (Doubao), DeepSeek, Tencent Cloud (Hunyuan TokenHub), Kimi (Moonshot), Zhipu AI,
MiniMax, Baidu Qianfan, Huawei Cloud MaaS, Xiaomi MiMo, local Ollama, self-hosted gateway, and any custom
OpenAI-compatible endpoint. Multiple providers and models coexist; one-click connectivity test, automatic model
listing, health probing. Standard OpenAI protocol with **SSE streaming**.

### 🛠️ Local agent with tool calling
Not just chat. A built-in agent engine decomposes tasks, calls tools, reads and writes workspace files, and generates
office documents — bounded by **deny / allow / ask permissions**, sensitive-path blocking, a local sandbox, and
per-action approval.

Three execution tiers, with the differences fully visible in the UI:

| Tier | Reasoning | Context | Step timeout | Parallel tools | Best for |
|---|---|---|---|---|---|
| **Fast** | low | 8 msgs / 8k tokens | 60 s | 6 | Q&A, summaries |
| **Balanced** (default) | medium | 24 msgs / 24k tokens | 120 s | 8 | Most daily work |
| **Max** | high | 40 msgs / 60k tokens | 300 s | 10 | Complex deliverables |

All three tiers send `reasoning_effort` explicitly rather than relying on provider defaults.

### 📄 Office document production (Word / PPT / Excel / PDF)
Generate and edit Word, PowerPoint, Excel, and PDF natively. Includes PDF parsing, local image OCR, batch file
processing, and QR code generation. Files are ready to use — not markdown to copy-paste.

### 🎙️ Meeting notes · 🎬 Text-to-video
- **Meeting notes**: mic recording or audio upload (WAV / MP3 / M4A / FLAC), normalized to 16 kHz mono WAV, sent to
your configured ASR service, then summarized by the current model in concise and formal versions. Audio, transcript,
and notes stay local.
- **Text-to-video**: Tongyi Wanxiang and Volcengine Ark Seedance. Async submission, background polling, automatic
download. Unfinished jobs resume after restart.
- **Credential safety**: ASR and video services share the same OS keychain encryption as model providers. Keys are
never sent to the renderer, never logged, never audited.

### 🔁 Workflows · Scheduled tasks · AI team · Skills · MCP
- **Workflows**: turn frequent tasks into reusable pipelines
- **Scheduled tasks**: run on a schedule, push results via email / DingTalk / Feishu webhooks
- **AI team**: six specialist roles (coordinator, researcher, analyst, writer, developer, reviewer) collaborating on complex goals
- **Skill center**: import and toggle local skills; ships with templates and links out to the external open Agent Skills catalog
- **MCP connections**: attach any MCP-compatible external tool or enterprise system

### 🔐 Local-first security design
- API keys encrypted via **Electron safeStorage**: Keychain on macOS, DPAPI on Windows. Ciphertext on disk; plaintext
never logged, never sent to the renderer
- Sessions, workflows, scheduled tasks, skills, MCP configs, and audit logs all live in local `userData`
- Least-privilege execution: **Seatbelt kernel sandbox** on macOS; allowlist + workspace boundary + high-risk command
blocking on Windows. Sensitive paths (`.env`, `.ssh`, private keys) are denied by default
- No backend to deploy; uninstalling doesn't orphan your data

### 🌐 Two equivalent ways to reach models

| Mode | Path | Backend needed? | For whom |
|---|---|---|---|
| **Direct (default)** | Client → provider API / local Ollama | ❌ None | Individuals, offline/air-gapped, privacy-sensitive |
| **Gateway (optional)** | Client → self-hosted AI Mate Gateway → provider | One stateless container | Teams needing unified keys, egress, and model aliases |

---

## 📦 Download & install

Pick the release for your OS — **the newest version differs between the two platforms**:

| Your system | Download | Notes |
|---|---|---|
| 🍎 **macOS** (Apple Silicon / Intel) | **[v1.6.3](https://github.com/WelliJohn/AI-Mate/releases/tag/v1.6.3)** | Newest features (meeting notes, text-to-video, five ASR backends). **No Windows build in this release.** |
| 🪟 **Windows 10 / 11** | **[v1.5.3](https://github.com/WelliJohn/AI-Mate/releases/tag/v1.5.3)** | Most complete stable Windows build: installer and portable |

All historical versions: [Releases](https://github.com/WelliJohn/AI-Mate/releases).

> ⚠️ **v1.6.3 does not include a Windows installer.** Windows users should use v1.5.3; the Windows build will be
> restored in a follow-up release.

### macOS (v1.6.3)

| Asset | Platform | Notes |
|---|---|---|
| `AI-Mate-1.6.3-arm64.dmg` | Apple Silicon | Recommended; drag into Applications |
| `AI-Mate-1.6.3-x64.dmg` | Intel Mac | Drag into Applications |
| `AI-Mate-1.6.3-arm64.zip` / `-x64.zip` | Matching arch | Portable, also used by the updater |
| `latest-mac.yml` | — | Update metadata; not for direct download |

### Windows (v1.5.3)

| Asset | Platform | Notes |
|---|---|---|
| `AI-Mate-Setup-1.5.3-x64.exe` | Windows 10 / 11 (Intel/AMD) | Recommended; NSIS installer |
| `AI-Mate-Setup-1.5.3-arm64.exe` | Windows on ARM | ARM64 installer |
| `AI-Mate-Portable-1.5.3-x64.exe` | Windows x64 | Portable, no install |
| `latest.yml` | — | Update metadata; not for direct download |

> These builds are **unsigned previews**, published as **Pre-releases** on GitHub, so they do not appear under
> `/releases/latest`. Use the version links above or the full release list.

### What may block first launch

> **macOS note.** The build is ad-hoc signed (no Apple Developer ID notarization). On first launch you may see
> *"AI Mate is damaged and can't be opened"* or *"cannot verify the developer"*. This is Gatekeeper blocking an
> unnotarized app — **not actual corruption**. Fix it with any of:
>
> - **GUI**: System Settings → Privacy & Security → scroll down → **Open Anyway**
> - **Terminal**: `xattr -dr com.apple.quarantine /Applications/AI\ Mate*.app`
> - **DMG helper**: mount the dmg and double-click *"Can't open? Double-click me (Gatekeeper unlock).command"*
>
> On Windows, SmartScreen may warn — choose **More info → Run anyway**.

> **About Python**: the open-source build does not bundle the 284 MB Python runtime. `python_run` / `shell_exec`
> fall back to system Python — `brew install python` on macOS, or install from [python.org](https://www.python.org)
> on Windows. The app auto-detects standard install locations and the `py` launcher.

---

## 🚀 Quick start

### Option 1: Purely local, no backend (recommended)

1. Get any OpenAI-compatible API key — or install [Ollama](https://ollama.com):
   ```bash
   ollama pull qwen2.5:7b-instruct
   ```
2. Launch the app and pick a template:

   | Provider | Base URL | Example model |
   |---|---|---|
   | Alibaba Bailian | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` |
   | Volcengine Ark | `https://ark.cn-beijing.volces.com/api/v3` | endpoint `ep-xxxx` |
   | DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` |
   | Tencent Cloud | `https://tokenhub.tencentmaas.com/v1` | `hy4` |
   | Kimi (Moonshot) | `https://api.moonshot.cn/v1` | `kimi-k3.1-pro` |
   | Zhipu AI | `https://open.bigmodel.cn/api/paas/v4` | `glm-5.3` |
   | MiniMax | `https://api.minimaxi.com/v1` | `MiniMax-M3.1-Flash` |
   | Baidu Qianfan | `https://qianfan.baidubce.com/v2` | `ernie-5.1` |
   | Huawei Cloud MaaS | `https://api.modelarts-maas.com/openai/v1` | `openpangu-2.1-pro` |
   | Xiaomi MiMo | `https://api.xiaomimimo.com/v1` | `mimo-v2.6-pro` |
   | Local Ollama | `http://127.0.0.1:11434/v1` | `qwen2.5:7b-instruct` (no key) |

3. Enter the key and model name, click **Test connection**, save, and start.

### Option 2: Build from source

```bash
cd ai-mate-mac
npm ci
npm run check     # lint + typecheck + unit/integration tests + build
npm run dist      # macOS: arm64 and x64 .dmg / .zip plus latest-mac.yml
npm run dist:win  # Windows: NSIS installer, portable, and latest.yml (run on Windows or CI)
```

> The same TypeScript source targets both systems via `src/main/platform/`: Seatbelt sandboxing, Vision OCR, sips
> and textutil on macOS; allowlist + workspace boundary, Windows.Media.Ocr, jimp + system WIC (with HEIC/WEBP
> fallback) on Windows. There is **no driver-free kernel-level directory sandbox on Windows**, so app-level allowlist
> and least privilege are used instead — the settings page states this plainly.

### Option 3: Optional self-hosted gateway

```bash
cd deploy/gateway
cp .env.example .env        # provider keys; optionally set GATEWAY_API_KEY
docker compose up -d --build
curl http://127.0.0.1:8080/health      # {"status":"UP"}
```

A **stateless, database-free, login-free** Spring Boot proxy: OpenAI-compatible, SSE chunk passthrough, optional
static Bearer key (constant-time comparison), permissive CORS. Add a "self-hosted gateway" provider in the client
with `http://<host>:8080/v1`. See [`deploy/gateway/README.md`](./deploy/gateway/README.md).

---

## 🏗️ Project structure

```
├── ai-mate-mac/        # Cross-platform Electron client (React 19 + Electron 45 + TypeScript)
│   ├── src/main/providers/   # Provider registry: direct / gateway dual mode
│   └── src/main/platform/    # Platform abstraction: macOS / Windows differences
├── ai-mate-server/     # Optional stateless model gateway (Spring Boot, pure forwarding)
├── deploy/gateway/     # Single-container Docker Compose for the gateway
├── docs/               # Architecture and build docs, product screenshots
└── .github/workflows/  # CI/CD: dual-platform release, quality gates, license checks
```

Further reading:
[Provider architecture](./docs/PROVIDER-ARCHITECTURE.md) ·
[Open-source refactor design](./docs/OPENSOURCE-REFACTOR-DESIGN.md) ·
[Build guide](./docs/BUILD.md)

---

## ✅ Clean dependencies, safe for commercial use

This project contains **no GPL / AGPL / SSPL copyleft runtime dependencies**. Everything is permissively licensed
(MIT / BSD / Apache-2.0 / ISC / MPL-2.0). `jszip`'s `(MIT OR GPL-3.0)` dual license is explicitly resolved to the
**MIT branch**. Full inventory in [`NOTICE`](./NOTICE). A CI license-check workflow blocks strong copyleft deps.

---

## ⚖️ License (Open Core dual licensing)

Choose one of the following — full details in [`LICENSE`](./LICENSE):

- **[Apache License 2.0](./LICENSE-APACHE)** — OSI-approved open source. Free for commercial use, modification, and
private deployment, provided copyright and license notices are retained.
- **[AI Mate Commercial License](./LICENSE-COMMERCIAL)** — for SaaS / closed-source distribution, enterprise
capabilities, warranty, and dedicated support. Contact `wellijohn1991@gmail.com`.

Enterprise add-ons and commercial licensing logic ship as **separate closed-source plugins**, outside this repository.

> ⚠️ **Trademark notice**: Apache 2.0 grants copyright only, **not trademark rights**. The "**AI Mate**" name and logo
> are trademarks and may not be used for derivative version naming, promotion, or domains without written permission.
> Derivative distributions must use an independent brand and state they are "built on AI Mate Community Core, not
> affiliated with or endorsed by the official project".

---

## ❓ FAQ

**Is it free? Any hidden costs?**
The client is fully open source under Apache 2.0. The only cost is your own model token usage — billed by whichever
provider you point it at. No markup, no credits.

**Are my conversations and files uploaded?**
No. There is no backend and no account system. Sessions, files, and audit logs live in local `userData`; keys are
encrypted in the OS keychain (macOS Keychain / Windows DPAPI). You can unplug the network to verify.

**Do I need an API key?**
No. Install [Ollama](https://ollama.com) to run local models for free, or use a self-hosted gateway. With cloud keys,
the client talks directly to the provider's official endpoint.

**Which providers are supported?**
Alibaba Bailian, Volcengine Ark, DeepSeek, Tencent Cloud, Kimi, Zhipu, MiniMax, Baidu Qianfan, Huawei Cloud, Xiaomi
MiMo, local Ollama, self-hosted gateway, and any OpenAI-compatible endpoint — all as ready-made templates.

**Are macOS and Windows feature-equivalent?**
Built from the same TypeScript source. Only OS-level capabilities (command sandbox, OCR, image transcoding) go
through the platform layer; the feature list is identical.

**macOS says "AI Mate is damaged" — what now?**
Not actual damage; Gatekeeper is blocking an unnotarized app. Either: ① System Settings → Privacy & Security →
Open Anyway; ② `xattr -dr com.apple.quarantine /Applications/AI\ Mate*.app`; ③ mount the dmg and run the bundled
unlock command.

**Linux support?**
No official build yet. The platform abstraction layer is in place; PRs welcome (see [CONTRIBUTING.md](./CONTRIBUTING.md)).

**Can I use it commercially?**
Yes. Dependencies are all permissive with no strong copyleft. For commercial licensing or dedicated support, see the
License section.

---

## 🤝 Community

Stars ⭐, issues, and pull requests are all welcome.

- 🐛 **Bugs & feature requests**: [GitHub Issues](https://github.com/WelliJohn/AI-Mate/issues) — include reproduction steps and environment
- 🔒 **Security issues**: **do not open a public issue** — disclose privately per [SECURITY.md](./SECURITY.md)
- 📝 **Contributing**: read [CONTRIBUTING.md](./CONTRIBUTING.md) and [CLA.md](./CLA.md) first; submitting implies Apache 2.0 licensing
- 🌈 **Code of conduct**: [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)
- 🗺️ **Roadmap**: [CHANGELOG.md](./CHANGELOG.md) and [Releases](https://github.com/WelliJohn/AI-Mate/releases)

<div align="center">

### ⭐ If this saved you a backend and an account

A star helps other people find it.

👉 **[Star the repo](https://github.com/WelliJohn/AI-Mate/stargazers)** · **[Download](https://github.com/WelliJohn/AI-Mate/releases)**

<br/>

<img src="https://api.star-history.com/svg?repos=WelliJohn/AI-Mate&type=Date" alt="Star History Chart" width="760" />

<br/>

<sub>Copyright (c) 2026 AI Mate · Contact: wellijohn1991@gmail.com</sub>

</div>
