<div align="center">

# ✨ AI Mate Community Core

### 你的 AI 办公伙伴，运行在你自己的电脑上 —— 无需登录，无需后台，数据不出本机。

把大模型对话、AI Agent、办公文档生产、工作流自动化装进一个本地优先的桌面工作台。
**直连你自己的模型 Key，开箱即用；也可以一键接入自托管网关，团队统一管控。**

<br/>

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-purple.svg)](./LICENSE-APACHE)
[![Platform: macOS](https://img.shields.io/badge/platform-macOS-arm64-lightgrey.svg)](./ai-mate-mac)
[![Node](https://img.shields.io/badge/node-%E2%89%A522.12-339933.svg)](https://nodejs.org)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](./CONTRIBUTING.md)
[![Open Core](https://img.shields.io/badge/Open%20Core-dual%20license-6c5ce7.svg)](./LICENSE)

**[快速开始](#-快速开始)** · **[能力总览](#-能力总览)** · **[模型网关](#-可选自托管模型网关)** · **[文档](./docs)** · **[贡献指南](./CONTRIBUTING.md)**

<br/>

![AI Mate 模型服务管理](./docs/assets/providers.png)

</div>

---

## 为什么选择 AI Mate？

市面上大多数 AI 办公产品是「登录即用」的云服务——你的对话、文件、API Key 都要经过别人的服务器，
还要按席位和积分付费。**AI Mate 反过来做**：

| | 传统云端 AI 办公 | **AI Mate（本项目）** |
|---|---|---|
| 账号 / 登录 | 必须注册、绑定手机号 | ✅ **零登录，打开就用** |
| 后端服务 | 强依赖厂商服务器 | ✅ **零后台，客户端独立运行** |
| 数据归属 | 对话与文件上传到云端 | ✅ **会话/文件/审计全部留在本机** |
| API Key | 存平台账户，按量计费 | ✅ **Key 存你自己的系统密钥箱** |
| 模型选择 | 平台限定的几个模型 | ✅ **任意 OpenAI 兼容端点自由切换** |
| 计费 | 订阅 + 积分 | ✅ **只用你自己的模型额度，无中间商加价** |

> 一句话：**这是一个真正属于你的、可离线、可审计、可二次开发的本地 AI 工作台。**

---

## 🧩 能力总览

### 🤖 多模型自由接入，一套界面统一管理
内置 **阿里云百炼、火山方舟（豆包）、DeepSeek、本地 Ollama、自托管网关、自定义 OpenAI 兼容端点**
六套模板，支持多 Provider、多模型并存。一键连通性测试、自动拉取模型清单、健康探测，
切换模型即时生效。模型回答走标准 OpenAI 协议，**SSE 流式输出**逐字呈现。

### 🛠️ 本地 AI Agent 与工具调用
不只是聊天。内置 Agent 编排引擎，可自主拆解任务、调用工具、读写工作区文件、生成办公文档，
配合 **deny / allow / ask 三级权限、敏感路径拦截、本地沙箱与逐项授权**，能力强但不越界。

### 📄 办公文档生产（Word / PPT / Excel / PDF）
内置文档技能，可直接生成和编辑 Word、PowerPoint、Excel、PDF，支持 PDF 解析、
图片本地 OCR、批量文件处理与二维码生成，结果文件即用即走。

### 🔁 工作流 · 定时任务 · AI 团队 · 技能 · MCP
- **工作流**：把高频任务沉淀为可复用流程；
- **定时任务**：到点自动执行，结果通过邮件 / 钉钉 / 飞书 Webhook 推送；
- **AI 团队**：协调、研究、分析、写作、开发、审查六位专家协作完成复杂目标；
- **技能中心**：本地技能导入与启停，随应用内置丰富模板；
- **MCP 应用连接**：接入任意兼容 MCP 的外部工具与企业系统。

### 🔐 本地优先的安全设计
- API Key 经 **macOS Keychain（Electron safeStorage）加密**，密文单独落盘，
  明文不进日志、不下发渲染层、不写入审计；
- 会话、工作流、定时任务、技能、MCP 配置、审计日志全部保存在本机 `userData`；
- 卸载或不部署任何后端，历史数据与配置都不会丢失。

### 🌐 两种等价的模型接入方式
同一套 Provider 抽象，切换无需改代码：

| 模式 | 链路 | 需要后端？ | 适合谁 |
|---|---|---|---|
| **直连模式（默认）** | 客户端 → 厂商 API / 本地 Ollama | ❌ 零进程 | 个人、内网/离线、隐私敏感 |
| **网关模式（可选）** | 客户端 → 自托管 AI Mate Gateway → 厂商 | 一个无状态容器 | 团队统一 Key、统一出口、模型别名治理 |

---

## 🖼️ 产品预览

<details open>
<summary><b>首启模型服务引导</b>（零登录，配置一个 Provider 即可开始）</summary>
<br/>

![首启引导](./docs/assets/onboarding.png)

</details>

<details>
<summary><b>智能办公工作台</b>（对话、Agent、会话历史、模型快速切换）</summary>
<br/>

![工作台](./docs/assets/workbench.png)

</details>

<details>
<summary><b>模型服务管理</b>（多 Provider、多模型、连通性检测、密钥本地加密）</summary>
<br/>

![模型服务管理](./docs/assets/providers.png)

</details>

---

## 📦 下载安装

预编译安装包发布在 [GitHub Releases](../../releases)，无需从源码构建即可使用。

| 资产 | 适用机型 | 说明 |
|---|---|---|
| `AI-Mate-<版本>-arm64.dmg` | Apple Silicon（M 系列芯片） | 推荐，挂载后拖入「应用程序」 |
| `AI-Mate-<版本>-x64.dmg` | Intel 芯片 Mac | 挂载后拖入「应用程序」 |
| `AI-Mate-Setup-<版本>-x64.exe` | Windows x64（Intel/AMD） | NSIS 安装包，可选安装目录、创建快捷方式 |
| `AI-Mate-Setup-<版本>-arm64.exe` | Windows on ARM | ARM64 安装包 |
| `AI-Mate-Portable-<版本>-x64.exe` | Windows x64 | 免安装绿色版，解压即用 |
| `AI-Mate-<版本>-*.zip` | macOS 对应架构 | 免安装绿色版，供自动更新与解压即用 |
| `latest-mac.yml` / `latest.yml` | — | 应用内更新元数据，普通用户无需下载 |

> macOS 当前为 ad-hoc 签名（暂无 Apple Developer ID 公证）。首次打开如被 Gatekeeper 拦截，
> 请在「系统设置 → 隐私与安全性」中点击「仍要打开」，或对 App 执行：
> `xattr -dr com.apple.quarantine "/Applications/AI Mate.app"`。
> Windows 如出现 SmartScreen 提示，选择「更多信息 → 仍要运行」（未购买代码签名证书前的预期行为）。

### 应用内自动更新

应用内置基于 `electron-updater` 的更新器（MIT 许可）。在「偏好设置 → 关于产品 → 软件更新」中
点击「检查更新」，发现新版本后可一键下载并在重启后安装；更新源即上方 GitHub Releases，
全程不经过任何后台服务器。你也可以随时在 Releases 页面手动下载新版覆盖安装。

> **关于 Python 能力**：开源版本不内嵌 284MB 的 Python 运行时以减小体积。`python_run` /
> `shell_exec` 中的 `python3` 会自动回退到系统 Python（推荐 `brew install python` 或从
> [python.org](https://www.python.org) 安装）；未安装时相关工具会给出明确提示，其余功能不受影响。

---

## 🚀 快速开始

### 方式一：纯本地，无需任何后端（推荐首次体验）

1. 准备任一 OpenAI 兼容 API 的 Key；或安装 [Ollama](https://ollama.com) 后执行：
   ```bash
   ollama pull qwen2.5:7b-instruct
   ```
2. 启动客户端，在首启引导中选择模板：

   | 服务商 | Base URL | 模型名示例 |
   |---|---|---|
   | 阿里云百炼 | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` |
   | 火山方舟 | `https://ark.cn-beijing.volces.com/api/v3` | 接入点 `ep-xxxx` |
   | DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` |
   | 本地 Ollama | `http://127.0.0.1:11434/v1` | `qwen2.5:7b-instruct`（免 Key） |

3. 填入 API Key 与模型名，点击「测试连接」通过后保存，即可开始对话与 Agent 任务。

### 方式二：从源码构建

```bash
cd ai-mate-mac
npm ci
npm run check     # lint + 类型检查 + 单元/集成测试 + 构建
npm run dist      # macOS：产出 release/ 下 arm64 与 x64 的 .dmg / .zip 及 latest-mac.yml
npm run dist:win  # Windows：产出 NSIS 安装包、portable 绿色版及 latest.yml（需在 Windows 或 CI 上运行）
```

> 同一套 TypeScript 源码通过 `src/main/platform/` 平台抽象层适配两个系统：macOS 走 Seatbelt
> 沙箱、Vision OCR、sips、textutil；Windows 走白名单 + 工作区边界约束、内置 Windows.Media.Ocr、
> 纯 JS（jimp）图像转码与 RTF/ODT 文档解析。Windows 的内核级目录沙箱无等价免驱动方案，
> 因此以应用层白名单与最小权限替代；密钥在 Windows 上经 DPAPI（Electron safeStorage）加密。

### 方式三：可选的自托管模型网关

```bash
cd deploy/gateway
cp .env.example .env        # 填入厂商 Key，可选设置 GATEWAY_API_KEY
docker compose up -d --build
curl http://127.0.0.1:8080/health      # {"status":"UP"}
```

网关是一个**无状态、无数据库、无登录**的 Spring Boot 代理：OpenAI 兼容、SSE 逐块透传、
可选静态 Bearer Key（常量时间比较）、全开放 CORS。客户端新建「自托管网关」Provider，
地址填 `http://<主机>:8080/v1` 即可。详见 [`deploy/gateway/README.md`](./deploy/gateway/README.md)。

---

## 🏗️ 项目结构

```
01-community-core/
├── ai-mate-mac/        # macOS Electron 客户端（React 19 + Electron 45 + TypeScript）
│   └── src/main/providers/   # 模型服务注册表：直连/网关双模式核心
├── ai-mate-server/     # 可选：无状态模型网关（Spring Boot，纯转发，无 DB/登录）
├── ai-mate-windows/    # Windows 同源客户端（待从 mac 重新同源）
├── deploy/gateway/     # 网关单容器 Docker Compose
├── docs/               # 架构与构建文档
└── .github/workflows/  # CI：客户端、网关、依赖许可证检查
```

想深入了解设计，推荐阅读：
[Provider 架构说明](./docs/PROVIDER-ARCHITECTURE.md) ·
[开源重构设计](./docs/OPENSOURCE-REFACTOR-DESIGN.md) ·
[编译指南](./docs/BUILD.md)

---

## ✅ 依赖干净，可放心商用

本项目**不包含任何 GPL / AGPL / SSPL 等强 Copyleft 运行时依赖**，全部为与 Apache 2.0
兼容的宽松许可（MIT / BSD / Apache-2.0 / ISC / MPL-2.0 等）。其中 `jszip` 的
`(MIT OR GPL-3.0)` 双许可已明确选择 **MIT 分支**，完整清单见 [`NOTICE`](./NOTICE)。
CI 中的 License Check 工作流会自动拦截强 Copyleft 依赖，守护合规底线。

---

## ⚖️ 许可证（Open Core 双许可）

使用前请在以下两种许可中**二选一**，完整说明见 [`LICENSE`](./LICENSE)：

- **[Apache License 2.0](./LICENSE-APACHE)**：OSI 认可的开源许可，可免费商用、修改、私有化部署，需保留版权与许可声明。
- **[AI Mate 商业许可](./LICENSE-COMMERCIAL)**：面向 SaaS/闭源分发、企业增值能力、授权担保与专属支持，联系 `wellijohn1991@gmail.com`。

企业增值功能、商业化鉴权 / 授权逻辑以**独立闭源插件**形式提供，不在本开源仓库内。

> ⚠️ **商标声明**：Apache 2.0 仅授权源码著作权，**不授予商标权**。
> 「**AI Mate**」名称与 Logo 为商标，未经书面许可不得用于衍生版本命名、宣传、域名等；
> 分发衍生版本须使用独立品牌并声明「基于 AI Mate Community Core 构建，与官方无隶属或背书关系」。

---

## 🤝 加入社区

欢迎 Star ⭐、提 Issue 与 Pull Request！

- 🐛 缺陷与需求：使用 [Issue 模板](/.github/ISSUE_TEMPLATE)，附复现步骤与环境
- 🔒 安全漏洞：**请勿公开提 Issue**，按 [SECURITY.md](./SECURITY.md) 私下披露
- 📝 贡献代码：先读 [CONTRIBUTING.md](./CONTRIBUTING.md) 与 [CLA.md](./CLA.md)，提交即表示同意以 Apache 2.0 授权
- 🌈 社区公约：见 [Code of Conduct](./CODE_OF_CONDUCT.md)

<div align="center">

**如果这个项目帮你省下了一套后端和一个账号，欢迎点一个 Star 让更多人看到它。**

[![Star History](https://img.shields.io/badge/⭐%20Star%20us-your%20support-6c5ce7?style=for-the-badge)](#)

<sub>Copyright (c) 2026 AI Mate · Contact: wellijohn1991@gmail.com</sub>

</div>
