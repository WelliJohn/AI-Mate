<div align="center">

# ✨ AI Mate

### 运行在你自己电脑上的 AI 办公工作台

#### 无需登录 · 无需后台 · 数据不出本机 · 一个 App 装下对话、Agent 与办公自动化

把大模型对话、AI Agent、办公文档生产、工作流自动化装进一个本地优先（local-first）的桌面应用。
直连你自己的模型 Key，开箱即用；也可一键接入自托管网关，供团队统一管控。

<br/>

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-7c3aed?style=for-the-badge&logo=apache)](./LICENSE-APACHE)
[![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon%20%7C%20Intel-000000?style=for-the-badge&logo=apple)](./ai-mate-desktop)
[![Windows](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4?style=for-the-badge&logo=windows95)](./ai-mate-desktop)
[![Node](https://img.shields.io/badge/Node-%E2%89%A522.12-339933?style=for-the-badge&logo=nodedotjs)](https://nodejs.org)
[![Electron](https://img.shields.io/badge/Electron-45-47848F?style=for-the-badge&logo=electron)](./ai-mate-desktop)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-22c55e?style=for-the-badge)](./CONTRIBUTING.md)

[![Latest Release](https://img.shields.io/github/v/release/WelliJohn/AI-Mate?style=for-the-badge&label=%E6%9C%80%E6%96%B0%E7%89%88%E6%9C%AC&color=7c3aed&include_prereleases)](https://github.com/WelliJohn/AI-Mate/releases)
[![Total Downloads](https://img.shields.io/github/downloads/WelliJohn/AI-Mate/total?style=for-the-badge&logo=github&label=%E4%B8%8B%E8%BD%BD%E9%87%8F)](https://github.com/WelliJohn/AI-Mate/releases)
[![GitHub Stars](https://img.shields.io/github/stars/WelliJohn/AI-Mate?style=for-the-badge&logo=github&label=Stars&color=FFD866)](https://github.com/WelliJohn/AI-Mate/stargazers)
[![GitHub Forks](https://img.shields.io/github/forks/WelliJohn/AI-Mate?style=for-the-badge&logo=github&label=Forks)](https://github.com/WelliJohn/AI-Mate/network/members)
[![GitHub Issues](https://img.shields.io/github/issues/WelliJohn/AI-Mate?style=for-the-badge&logo=github&label=Issues&color=22c55e)](https://github.com/WelliJohn/AI-Mate/issues)
[![GitHub Contributors](https://img.shields.io/github/contributors/WelliJohn/AI-Mate?style=for-the-badge&label=%E8%B4%A1%E7%8C%AE%E8%80%85)](https://github.com/WelliJohn/AI-Mate/graphs/contributors)

<br/>

**[⬇️ 下载安装](#-下载安装)** · **[🚀 快速开始](#-快速开始)** · **[🧩 能力总览](#-能力总览)** · **[❓ FAQ](#-faq)** · **[🏗️ 架构文档](./docs)** · **[🤝 贡献指南](./CONTRIBUTING.md)**

<br/>

<img src="./docs/assets/workbench.png" alt="AI Mate 智能办公工作台" width="820" />

<sub>💬 多模型对话 · 🎙️ 会议纪要 · 🎬 文生视频 · 📄 文档生产 · 🔐 全本地运行</sub>

<br/>

<sub>
<b>开源免费 · 本地优先的 AI 客户端与大模型工作台</b>：
AI Agent 工作区、Word / PPT / Excel / PDF 生成、工作流与定时任务、MCP 应用连接、
10 家主流大模型厂商直连（OpenAI 兼容）· macOS + Windows 双平台 · Apache 2.0
</sub>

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

### ⏱️ 30 秒上手

1. **[下载安装](https://github.com/WelliJohn/AI-Mate/releases)**（macOS / Windows 双平台，免配置）
2. 打开后在首启引导里挑一个厂商模板 → **粘贴你的 API Key** → 点「测试连接」
3. 在空会话页**点一张场景卡片**（周报 / PPT / 会议纪要 / 表格分析等 12 个内置场景），
   任务提示词和执行模式会自动填好，直接发送即可拿到 Word / PPT / Excel / PDF 成品

> 没有 Key？装个 [Ollama](https://ollama.com) 跑本地模型，**一分钱不花**也能完整体验。

### 🙋 这个项目适合谁

| 你是… | 你会得到 |
|---|---|
| **隐私敏感的个人用户** | 对话与文件不离开电脑，Key 进系统密钥箱 |
| **想省订阅费的重度用户** | 只用自己的模型额度，不按席位/积分二次收费 |
| **开发者 / 二次开发者** | Apache 2.0 全开源，Provider 抽象可扩展任意端点 |
| **小团队** | 可选自托管网关：统一 Key、统一出口、模型别名治理 |
| **想跑本地模型的人** | 一键接入 Ollama，断网可用 |

### 🎯 一图看懂核心亮点

<div align="center">

| 🔒 **隐私优先** | 🧩 **模型自由** | 🖥️ **双平台原生** | ⚡ **更新可控** |
|:---:|:---:|:---:|:---:|
| Key 经系统密钥箱加密<br>数据全程不出本机 | 10 家云端厂商 / Ollama<br>任意 OpenAI 兼容端点 | macOS + Windows<br>同一套源码同源构建 | 签名版应用内更新<br>未签名预览版手动下载 |

</div>

---

## 📣 最近更新（v1.7.0）

- ✍️ **运行中继续输入**：上一轮任务执行期间输入框不再禁用，新消息进入「待发送」列表；本轮结束后按顺序自动发送，支持逐条移除与失败重试，不用再等任务结束才能安排下一步（1.7.0）
- 🪟 **修复 Windows 启动崩溃**：解决 Windows 安装包缺失 canvas 二进制时 `DOMMatrix is not defined` 导致主进程无法启动的问题，PDF 解析改为惰性加载，异常不再拖垮应用启动（1.6.6）
- 🪟 **Windows 安装包补齐**：修复 Windows 单测的环境变量污染、Electron 懒下载与 `--import` 路径问题，v1.6.5 同时提供 Windows x64 / arm64 安装包、x64 绿色版与自动更新清单，不再只有 macOS 产物（1.6.5）
- 🎙️ **会议纪要上线**：麦克风录音（边说边显示实时转写）或上传音频，自动完成语音识别与「简洁 / 正式」两版纪要；支持编辑、重命名、导出 Markdown，音频与纪要全部留在本机（1.6.3）
- 🗣️ **五种语音识别服务**：阿里云百炼通义千问 ASR、火山引擎豆包语音、讯飞语音听写、OpenAI 兼容 / 自托管 Whisper、本地 sherpa-onnx 服务；Key / Secret 同样经系统密钥箱加密（1.6.3）
- 🎬 **文生视频**：接入通义万相与火山方舟 Seedance，填写提示词即可异步生成；任务后台轮询、完成后自动下载到本机，支持预览、重命名、导出（1.6.3）
- 🍎 **Intel Mac 本机 OCR 修复**：随包 Vision OCR 助手改为 arm64 + x86_64 通用二进制，最低系统与 Electron 45 对齐到 macOS 13，Intel 机型不再出现「Bad CPU type」（1.6.3）
- 🪟 **Windows / macOS 细节对齐**：Windows 录音前检查系统麦克风隐私状态，权限提示、密钥箱说明、文件管理器名称与 SmartScreen 指引均按平台显示，不再出现 macOS 专属文案（1.6.3）
- 🪫 **未签名预览版更新更安全**：自动识别 ad-hoc / 未签名构建，不再尝试注定失败的应用内安装，也不会在退出时自动安装；改为检查版本后打开发布页手动下载，更新卡片直接显示「未签名预览版」与更新说明（1.5.3）
- 📘 **新增「安装与帮助」页**：内置 macOS Gatekeeper、Windows SmartScreen 处理步骤，可一键复制解除隔离命令，并提供更新方式、凭证失效恢复和问题反馈入口（1.5.3）
- 🔑 **凭证失效可恢复**：未签名版本换签名后，旧的 API Key / MCP 凭证可能无法解密；现在模型服务页与全局横幅会明确提示并支持重新填写，启动不再中断，会话与文件不受影响（1.5.3）
- 🪟 **Windows 与 macOS 深度对齐**：中文应用菜单、窗口/任务栏图标、完整快捷键与菜单项一次补齐；Windows 用户看到的交互与 macOS 保持一致（1.5.2）
- 🧰 **Windows 命令执行修复**：PowerShell 脚本带 UTF-8 BOM，中文命令与中文路径不再乱码；子进程补齐系统环境变量，`git` / `npm` / `python` / PowerShell 均可正常启动（1.5.2）
- 🐍 **Windows Python 修复**：`py` 启动器参数顺序修正为 `py -3 -B …`，仅安装 py 启动器的机器也能运行 `python_run`；自动识别用户级 Git 安装目录（1.5.2）
- 🔐 **Windows 安全修复**：反斜杠路径的私钥/凭证访问会被正确拦截；`git log --format`、`npm run format` 不再被误判为格式化磁盘（1.5.2）
- ♻️ **绿色版更新提示**：Windows Portable 版不再尝试安装 NSIS 更新包，改为提示从 Release 手动覆盖；自动更新清单只保留安装版（1.5.2）
- 🎛️ **更清爽的执行模式**：输入框上方只保留「快速 / 均衡 / 极致」，移除上下文条数、等待时长等技术性说明，悬浮即可看到一句话差异（1.5.1）
- 🧩 **模型配置弹窗重做**：服务信息、身份验证、可用模型、生成参数四个分区，补齐字段说明与温度滑杆，底部操作栏常驻，长表单不再贴边（1.5.1）
- ✏️ **任务标题重命名 + 对话导出**：会话标题支持双击就地改名（Enter 保存 / Esc 取消）；会话头部可一键导出 Markdown，按时间顺序保留提问、回答与附件名，自动剔除思考过程、执行日志和密钥（1.5.0）
- 🔎 **搜索覆盖对话正文**：左侧任务搜索从「仅标题」升级为「标题 + 消息内容」，命中正文时显示上下文片段，并支持一键清除（1.5.0）
- 🛡️ **更稳的交互与恢复**：删除/高风险操作统一为应用内确认弹窗；弹窗支持 Esc 关闭、焦点循环与背景滚动锁定；新增崩溃兜底页与启动失败重试，不再白屏（1.5.0）
- ⌨️ **快捷键速查**：新增 `⌘/Ctrl + 1–8` 页面跳转，设置页提供完整快捷键表（1.5.0）
- 🪟 **修复 Windows 工作区路径**：上下级目录、盘符根目录与新建文件路径拼接同时兼容 `/` 与 `\`（1.5.0）
- 🧩 **场景模板库上线**：空会话页从 3 张卡片扩展为 12 个可直接点击的办公场景（周报、PPT、会议纪要、表格分析、合同审阅、竞品分析等），点击即自动填好任务提示词与执行模式，并标注预期产出（Word / PPT / Excel / 文字）（1.4.0）
- ⚙️ **三档执行模式重构**：快速 / 均衡 / 极致现在真正拉开差异——「均衡」改为显式下发 `reasoning_effort: medium`（此前省略导致部分厂商按 high 运行，反而更慢）；历史上下文改为条数 + token 双预算（8k / 24k / 60k）；并行工具数 6 / 8 / 10；快速档跳过检索复核以省往返（1.4.0）
- 🎬 新增 ffmpeg 演示录制脚本 `scripts/record-demo-gif.sh`，可复现 README 中的场景演示 GIF（1.4.0）
- 🧹 清理开源重构遗留的旧商业版更新说明文件（1.4.0）
- 历史版本（1.3.2 及更早）见下方完整记录

<details>
<summary>📜 展开查看 1.3.x 历史更新</summary>

- 🪟 **模型配置弹窗可滚动性与边距修复**：矮窗口下内容超出可正常滚动、滚动条清晰可见，模板卡片不再贴边（1.3.2）
- 🩹 **修复 Windows 导出 PDF 标题/表头中文乱码**：随包补齐 Noto Sans SC Bold 字体并过滤 pdfkit 不支持的 ttc 集合，Windows CI 发布链路恢复（1.3.1）
- 🧩 技能中心新增外部开源技能官方目录跳转入口，下载后可本地导入（1.3.1）
- 🪟 **Windows 功能全面对齐 macOS**：Python 标准安装位/py 启动器自动探测、PowerShell 超长命令分块执行、HEIC/WEBP 图片 WIC 兜底转码、Word COM 遗留文档提取（1.3.0）
- ⌨️ 跨平台快捷键与文案：Windows 下 Ctrl+N/K/, 生效，密钥箱/沙箱/文件管理器等文案按平台显示，不再硬编码 macOS（1.3.0）
- 🔔 Windows 应用身份（AUMID）与完整应用菜单、MCP stdio 受信 PATH 注入、OCR 改用路径 API 兼容 UNC（1.3.0）
- 📄 Word/PDF 中文导出全面修复：跨平台中文字体栈（告别 Windows 方框）、AUTO 比例行距、Markdown 原生渲染；PDF 真表格、配图、页码与截断提示（1.2.0）
- 📊 PPT 引擎重构：统一设计令牌、删除无数据源假图表、新增章节分隔页与数据表格页（1.2.0）
- 🔐 本地日志脱敏 + AES-256-GCM 加密落盘、全局异常捕获、IPC 全通道来源守卫（1.2.0）
- 🚦 修复私有仓库发布后清单校验误报 404：改为经 GitHub Assets API 下载更新清单（1.1.4）
- 📦 完整记录见 [CHANGELOG.md](./CHANGELOG.md)

</details>

---

## 🧩 能力总览

### 🤖 多模型自由接入，一套界面统一管理
内置 **阿里云百炼、火山方舟（豆包）、DeepSeek、腾讯云（混元 TokenHub）、Kimi（月之暗面）、智谱 AI、
MiniMax、百度智能云（千帆）、华为云（MaaS）、小米 MiMo、本地 Ollama、自托管网关、自定义 OpenAI 兼容端点**
十三套模板，支持多 Provider、多模型并存。一键连通性测试、自动拉取模型清单、健康探测，
切换模型即时生效。模型回答走标准 OpenAI 协议，**SSE 流式输出**逐字呈现。

### 🛠️ 本地 AI Agent 与工具调用
不只是聊天。内置 Agent 编排引擎，可自主拆解任务、调用工具、读写工作区文件、生成办公文档，
配合 **deny / allow / ask 三级权限、敏感路径拦截、本地沙箱与逐项授权**，能力强但不越界。

执行强度提供 **快速 / 均衡 / 极致** 三档，差异对用户完全透明（按钮悬浮可见具体参数）：

| 档位 | 思考强度 | 上下文预算 | 单步超时 | 并行工具 | 检索复核 | 适合 |
|---|---|---|---|---|---|---|
| **快速** | low | 8 条 / 8k token | 60 秒 | 6 | 不复核 | 问答、摘要、轻量任务 |
| **均衡**（默认） | medium | 24 条 / 24k token | 120 秒 | 8 | 2 次检索后复核 | 大多数日常办公 |
| **极致** | high | 40 条 / 60k token | 300 秒 | 10 | 1 次检索即复核 | 复杂方案、重要交付 |

三档都会显式向模型下发 `reasoning_effort`，不再依赖厂商默认值；工具步数上限统一由设置项
控制，避免「选了快速却仍跑满 150 步」。

### 📄 办公文档生产（Word / PPT / Excel / PDF）
内置文档技能，可直接生成和编辑 Word、PowerPoint、Excel、PDF，支持 PDF 解析、
图片本地 OCR、批量文件处理与二维码生成，结果文件即用即走。

### 🎙️ 会议纪要 · 🎬 文生视频（本地优先）
- **会议纪要**：麦克风实时录音转写或上传 WAV / MP3 / M4A / FLAC 音频，客户端统一归一化为
  16kHz 单声道 WAV，交给已配置的 ASR 服务转写，再由当前模型生成简洁版与正式版纪要；
  音频、文稿、纪要全部保存在本机，支持编辑、重命名、重试与导出。
- **文生视频**：通义万相（阿里云百炼）与火山方舟 Seedance 双通道，提交异步任务后后台轮询，
  完成后自动下载到本机，支持预览、重命名、重新生成与导出；关闭应用后重启会继续未完成任务。
- **凭证安全**：ASR / 视频服务与模型服务使用同一套系统密钥箱加密，API Key 不下发渲染层、
  不写入日志与审计。

### 🔁 工作流 · 定时任务 · AI 团队 · 技能 · MCP
- **工作流**：把高频任务沉淀为可复用流程；
- **定时任务**：到点自动执行，结果通过邮件 / 钉钉 / 飞书 Webhook 推送；
- **AI 团队**：协调、研究、分析、写作、开发、审查六位专家协作完成复杂目标；
- **技能中心**：本地技能导入与启停，随应用内置丰富模板；另提供外部开源技能（Agent Skills 开放格式）官方目录跳转入口，可在源站下载 SKILL.md / 技能文件夹后本地导入，应用仅做导航、不托管第三方内容；
- **MCP 应用连接**：接入任意兼容 MCP 的外部工具与企业系统。

### 🔐 本地优先的安全设计
- API Key 经 **Electron safeStorage 系统级加密**：macOS 走 Keychain、Windows 走 DPAPI，
  密文单独落盘，明文不进日志、不下发渲染层、不写入审计；
- 会话、工作流、定时任务、技能、MCP 配置、审计日志全部保存在本机 `userData`；
- 命令执行遵循最小权限：macOS 经 Seatbelt 内核沙箱，Windows 经白名单 + 工作区边界 +
  高风险命令拦截，敏感路径（`.env`、`.ssh`、私钥证书）默认禁止访问；
- 卸载或不部署任何后端，历史数据与配置都不会丢失。

### 🌐 两种等价的模型接入方式
同一套 Provider 抽象，切换无需改代码：

| 模式 | 链路 | 需要后端？ | 适合谁 |
|---|---|---|---|
| **直连模式（默认）** | 客户端 → 厂商 API / 本地 Ollama | ❌ 零进程 | 个人、内网/离线、隐私敏感 |
| **网关模式（可选）** | 客户端 → 自托管 AI Mate Gateway → 厂商 | 一个无状态容器 | 团队统一 Key、统一出口、模型别名治理 |

---

## 🖼️ 产品预览

### 智能办公工作台
对话、AI Agent 工具调用、会话历史与模型快速切换集中在同一工作空间，流式逐字输出，可直接产出 Word / PPT / Excel / PDF。

<p align="center">
  <img src="./docs/assets/workbench.png" alt="智能办公工作台：多模型对话、Agent 工具调用、会话历史与文档生产" width="820" />
</p>

### 会议纪要
录音或上传音频，自动生成带时间戳、区分发言人的转写文稿，并提炼结构化会议纪要；音频、文稿与纪要全程保存在本机。

<p align="center">
  <img src="./docs/assets/meetings.png" alt="会议纪要：录音或上传音频，生成带时间戳、区分发言人的转写文稿" width="820" />
</p>

<p align="center">
  <img src="./docs/assets/meetings-minutes.png" alt="会议纪要：自动提炼摘要、讨论观点、会议决议、待办清单与遗留问题，支持简洁 / 正式风格切换" width="820" />
</p>

### 文生视频
用一句话描述画面，调用通义万相或火山 Seedance 生成视频；任务在后台异步执行，完成后自动下载到本机。

<p align="center">
  <img src="./docs/assets/videos.png" alt="文生视频：画面描述、比例 / 分辨率 / 时长设置，任务后台生成并自动下载" width="820" />
</p>

### 首启模型服务引导
零登录，配置一个 Provider 即可开始；内置主流厂商模板，连通性一键测试。

<p align="center">
  <img src="./docs/assets/onboarding.png" alt="首启模型服务引导" width="780" />
</p>

### 模型服务管理
13 套厂商模板开箱即用；多 Provider、多模型并存，支持模型清单拉取、健康探测与密钥本地加密。

<p align="center">
  <img src="./docs/assets/providers.png" alt="模型服务管理：13 套厂商模板（百炼、火山方舟、DeepSeek、腾讯云、Kimi、智谱、MiniMax、千帆、华为云、小米、Ollama、自托管网关、自定义 OpenAI 兼容端点）" width="780" />
</p>

<p align="center">
  <img src="./docs/assets/providers-configured.png" alt="已配置的模型服务：使用中标记、模型清单、连通性检测与密钥本地加密状态" width="780" />
</p>

---

## 📦 下载安装

**👉 [点此下载最新版 v1.7.0](https://github.com/WelliJohn/AI-Mate/releases/tag/v1.7.0)** —— 安装包约 150~240 MB，
双击即用，无需注册、无需配置服务器。也可持续从 [全部 Release](https://github.com/WelliJohn/AI-Mate/releases) 获取历史版本。

> 当前构建**未使用正式代码签名**，首次打开可能被 Gatekeeper / SmartScreen 拦截；GitHub Release
> 已作为正式版发布，但应用内仍按未签名构建处理，更新时请手动下载安装包覆盖安装。

| 资产 | 适用机型 | 说明 |
|---|---|---|
| `AI-Mate-1.7.0-arm64.dmg` | Apple Silicon（M 系列芯片） | 推荐，挂载后拖入「应用程序」 |
| `AI-Mate-1.7.0-x64.dmg` | Intel 芯片 Mac | 挂载后拖入「应用程序」 |
| `AI-Mate-Setup-1.7.0-x64.exe` | Windows 10 / 11（Intel/AMD） | NSIS 安装包，可选安装目录、创建快捷方式 |
| `AI-Mate-Setup-1.7.0-arm64.exe` | Windows on ARM | ARM64 安装包 |
| `AI-Mate-Portable-1.7.0-x64.exe` | Windows x64 | 免安装绿色版，解压即用 |
| `AI-Mate-1.7.0-*.zip` | macOS 对应架构 | 免安装绿色版，供自动更新与解压即用 |
| `latest-mac.yml` / `latest.yml` | — | 应用内更新元数据，普通用户无需下载 |

> macOS 当前为 ad-hoc 签名（暂无 Apple Developer ID 公证）。首次打开如提示
> **「AI Mate」已损坏，无法打开。你应该将它移到废纸篓。** 或「无法验证开发者」，
> 这是 Gatekeeper 对未公证 App 的隔离提示，**不是真损坏**，任选一种方式解除：
>
> - **方式一（推荐，图形界面）**：系统设置 → 隐私与安全性 → 滚到底部找到被拦截的提示 → 点击「仍要打开」，输入密码确认。
> - **方式二（一行命令，通用）**：打开「终端」粘贴执行（含浏览器重复下载产生的「AI Mate 2」等副本）：
>   ```bash
>   xattr -dr com.apple.quarantine /Applications/AI\ Mate*.app
>   ```
> - **方式三（DMG 内置工具）**：挂载 dmg 后双击里面的「打不开？双击我（Gatekeeper 解封）.command」，
>   自动扫描并解封所有已安装副本。
>
> Windows 如出现 SmartScreen 提示，选择「更多信息 → 仍要运行」（未购买代码签名证书前的预期行为）。

### 应用内更新与手动下载

应用内置基于 `electron-updater` 的更新器（MIT 许可）。在「偏好设置 → 关于产品 → 软件更新」中
点击「检查更新」，更新源即上方 GitHub Releases，全程不经过任何后台服务器。

- **已签名构建**（后续接入 Apple Developer ID / Windows 代码签名）：发现新版本后可一键下载并在重启后安装。
- **未签名 / ad-hoc 构建（当前默认）**：macOS 无法通过 Squirrel 的签名校验完成应用内安装，
  应用只检查版本并显示更新说明，点击「打开发布页下载」手动下载 DMG 覆盖安装；
  退出应用时也不会尝试自动安装。Windows NSIS 安装版仍可应用内更新，但会持续出现 SmartScreen 提示。
- **Windows 绿色版（Portable）**：不支持应用内自动更新，请从 Releases 下载新版安装包覆盖当前目录。

未签名预览版的 Gatekeeper / SmartScreen 步骤、解除隔离命令和凭证失效处理，均可在
「偏好设置 → 安装与帮助」中查看。

> **关于 Python 能力**：开源版本不内嵌 284MB 的 Python 运行时以减小体积。`python_run` /
> `shell_exec` 中的 `python3` 会自动回退到系统 Python——macOS 推荐 `brew install python`，
> Windows 从 [python.org](https://www.python.org) 或 Microsoft Store 安装即可，应用会自动探测
> 标准安装目录（`Python3xx`）、`py` 启动器与系统受信路径，无需手动配置 PATH；
> 未安装时相关工具会给出明确提示，其余功能不受影响。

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
   | 腾讯云（混元 TokenHub） | `https://tokenhub.tencentmaas.com/v1` | `hy4` |
   | Kimi（月之暗面） | `https://api.moonshot.cn/v1` | `kimi-k3.1-pro` |
   | 智谱 AI（GLM） | `https://open.bigmodel.cn/api/paas/v4` | `glm-5.3` |
   | MiniMax | `https://api.minimaxi.com/v1` | `MiniMax-M3.1-Flash` |
   | 百度智能云（千帆） | `https://qianfan.baidubce.com/v2` | `ernie-5.1` |
   | 华为云（MaaS） | `https://api.modelarts-maas.com/openai/v1` | `openpangu-2.1-pro` |
   | 小米（MiMo） | `https://api.xiaomimimo.com/v1` | `mimo-v2.6-pro` |
   | 本地 Ollama | `http://127.0.0.1:11434/v1` | `qwen2.5:7b-instruct`（免 Key） |

3. 填入 API Key 与模型名，点击「测试连接」通过后保存，即可开始对话与 Agent 任务。

### 方式二：从源码构建

```bash
cd ai-mate-desktop
npm ci
npm run check     # lint + 类型检查 + 单元/集成测试 + 构建
npm run dist      # macOS：产出 release/ 下 arm64 与 x64 的 .dmg / .zip 及 latest-mac.yml
npm run dist:win  # Windows：产出 NSIS 安装包、portable 绿色版及 latest.yml（需在 Windows 或 CI 上运行）
```

> 同一套 TypeScript 源码通过 `src/main/platform/` 平台抽象层适配两个系统：macOS 走 Seatbelt
> 沙箱、Vision OCR、sips、textutil；Windows 走白名单 + 工作区边界约束、内置 Windows.Media.Ocr、
> jimp + 系统 WIC 图像转码（含 HEIC/WEBP 兜底）、RTF/ODT 纯 JS 解析与 Word COM 遗留文档兜底。
> Windows 的内核级目录沙箱无等价免驱动方案，因此以应用层白名单与最小权限替代（设置页会如实说明
> 本平台无内核沙箱）；密钥在 Windows 上经 DPAPI（Electron safeStorage）加密。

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
├── ai-mate-desktop/        # 跨平台 Electron 客户端（React 19 + Electron 45 + TypeScript）
│   ├── src/main/providers/   # 模型服务注册表：直连/网关双模式核心
│   └── src/main/platform/    # 平台抽象层：macOS / Windows / Linux 差异收敛
├── ai-mate-server/     # 可选：无状态模型网关（Spring Boot，纯转发，无 DB/登录）
├── deploy/gateway/     # 网关单容器 Docker Compose
├── docs/               # 架构与构建文档、产品截图
└── .github/workflows/  # CI/CD：双平台构建发布、质量门禁、许可证检查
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

## ❓ FAQ

**Q：收费吗？有隐藏成本吗？**
客户端完全免费开源（Apache 2.0）。唯一的开销是你自己的模型 Token 费——用哪家的 Key 就走哪家的账单，我们不抽成、不卖积分。

**Q：我的对话和文件会被上传吗？**
不会。没有后端、没有账号体系，会话、文件、审计日志全部落在本机 `userData`，Key 用系统密钥箱（macOS Keychain / Windows DPAPI）加密存储。你可以拔网线验证。

**Q：必须有 API Key 吗？**
不是。装 [Ollama](https://ollama.com) 即可本地免费跑模型；或接入自托管网关。用云厂商 Key 时也只直连厂商官方端点。

**Q：支持哪些模型厂商？**
阿里云百炼、火山方舟、DeepSeek、腾讯云、Kimi、智谱、MiniMax、百度千帆、华为云、小米、本地 Ollama、自托管网关，以及任意 OpenAI 兼容端点——都是预置模板，粘贴 Key 即用。

**Q：macOS 和 Windows 功能一致吗？**
同一套 TypeScript 源码同源构建，仅在命令沙箱、OCR、图像转码等系统能力上走平台适配层，功能清单一致。

**Q：macOS 提示「AI Mate 已损坏，无法打开，应该移到废纸篓」？**
不是真损坏，是 Gatekeeper 拦截未公证 App。任选一种：① 系统设置 → 隐私与安全性 → 底部「仍要打开」；
② 终端执行 `xattr -dr com.apple.quarantine /Applications/AI\ Mate*.app`；
③ 挂载 dmg 后双击内置的「打不开？双击我（Gatekeeper 解封）.command」。

**Q：支持 Linux 吗？**
暂无官方安装包；平台抽象层已预留，欢迎 PR（见 [CONTRIBUTING.md](./CONTRIBUTING.md)）。

**Q：企业能商用吗？**
可以。依赖全为宽松许可、无强 Copyleft（见下文「依赖干净，可放心商用」）；需要商业授权或专属支持见「许可证」一节。

---

## 🤝 加入社区

欢迎 Star ⭐、提 Issue 与 Pull Request！

- 🐛 缺陷与需求：到 [GitHub Issues](https://github.com/WelliJohn/AI-Mate/issues) 反馈，附复现步骤与环境
- 🔒 安全漏洞：**请勿公开提 Issue**，按 [SECURITY.md](./SECURITY.md) 私下披露
- 📝 贡献代码：先读 [CONTRIBUTING.md](./CONTRIBUTING.md) 与 [CLA.md](./CLA.md)，提交即表示同意以 Apache 2.0 授权
- 🌈 社区公约：见 [Code of Conduct](./CODE_OF_CONDUCT.md)
- 🗺️ 版本路线与已发布能力：见 [CHANGELOG.md](./CHANGELOG.md) 与 [Releases](https://github.com/WelliJohn/AI-Mate/releases)

### 💡 没有想法也能帮忙

点个 Star、转发给需要的人、或者在 Issues 里说一句「我在 ×× 平台用起来有个问题」——
对开源项目来说，**Star 数直接决定它能被多少人搜到**。

<div align="center">

### ⭐ 如果这个项目帮你省下了一套后端和一个账号

欢迎点 Star 让更多人看到它，也欢迎 Issue 与 PR 一起把它做得更好。

👉 **[点亮 Star](https://github.com/WelliJohn/AI-Mate/stargazers)** · **[下载最新版本](https://github.com/WelliJohn/AI-Mate/releases)** · **[Watch 追踪更新](https://github.com/WelliJohn/AI-Mate/releases)**

<br/>

<sub>Copyright (c) 2026 AI Mate · Contact: wellijohn1991@gmail.com</sub>

</div>
