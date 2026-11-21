<div align="center">

# AI Mate Community Core

### 直连优先的本地 AI 工作台 · Open Core 双许可开源

无需登录、无需后台即可完整运行 —— 在客户端直接配置阿里云百炼、火山方舟、DeepSeek、
本地 Ollama 或任意 OpenAI 兼容端点；需要团队统一出口时，再接入可选的自托管模型网关。

</div>

---

## 许可证（请先阅读）

本项目采用 **Open Core 双许可（Dual License）**，使用前请在以下两种许可中**二选一**：

| 许可 | 适用场景 | 说明 |
|---|---|---|
| **[Apache License 2.0](./LICENSE-APACHE)**（OSI 认可的开源许可） | 个人使用、二次开发、内部部署、遵守 Apache 2.0 条款的分发 | 免费、可商用，需保留版权与许可声明 |
| **[AI Mate 商业许可](./LICENSE-COMMERCIAL)** | SaaS/闭源分发、企业增值能力、需要授权担保与专属支持 | 联系 `wellijohn1991@gmail.com` 获取 |

完整说明见根目录 [`LICENSE`](./LICENSE)。企业增值功能、商业化鉴权 / 授权逻辑以**独立闭源插件**
形式提供，**不在本开源仓库内**，也不受 Apache 2.0 授权。

### 商标声明（重要）

> Apache License 2.0 **仅授权源代码著作权，不授予任何商标权。**
>
> 「**AI Mate**」名称、文字标识、**Logo / 图标**均为 AI Mate 的商标。未经书面许可，
> 你**不得**将其用于衍生版本命名、产品宣传、域名、社媒账号或任何暗示官方背书的用途。
> 分发衍生版本时必须使用独立品牌，并显著声明：
> 「本产品基于 AI Mate Community Core 构建，与 AI Mate 官方无隶属或背书关系。」

## 两种等价的模型接入方式

| 模式 | 链路 | 是否需要后端 | 适用场景 |
|---|---|---|---|
| **直连模式（默认）** | 客户端 → 厂商 OpenAI 兼容 API / 本地 Ollama | 否，零后端进程 | 个人、内网/离线、数据不出本机 |
| **网关模式（可选）** | 客户端 → 自托管 AI Mate Gateway → 厂商 | 仅一个无状态网关容器 | 团队统一 Key、统一出口、模型别名治理 |

两种模式在客户端是同一套 Provider 抽象，网关本身就是一个 OpenAI 兼容 provider，切换无需改代码。

## 核心能力

- **对话 / Agent / 工具调用**：本地 Agent 编排，统一工具权限（deny/allow/ask）、沙箱与审计。
- **多模型服务管理**：内置百炼 / 火山方舟 / DeepSeek / Ollama / 自定义 / 网关模板，
  支持多 provider、多模型、连通性测试、模型清单拉取。
- **本地密钥安全**：API Key 经 macOS Keychain（safeStorage）加密，密文单独落盘，
  明文不进日志、不下发渲染层。
- **本地优先存储**：会话、工作流、定时任务、技能、MCP 连接、审计全部保存在本机 userData。
- **工作流 / 定时任务 / AI 团队 / 技能 / MCP**：纯本地能力，结果可经邮件、钉钉、飞书推送。
- **可选模型网关**：无状态 Spring Boot 代理，OpenAI 兼容、SSE 透传，配置文件声明上游，无数据库无登录。

## 目录结构

```
01-community-core/
├── ai-mate-mac/             # macOS Electron 客户端（React 19 + Electron 45）
├── ai-mate-windows/         # Windows 同源客户端（待重新同源，见其 README）
├── ai-mate-server/          # 可选：无状态模型网关（纯转发，无登录/无 DB）
├── deploy/gateway/          # 网关单容器 Docker Compose + .env 示例
├── docs/                    # 架构、构建、开源重构说明
├── scripts/                 # 构建 / 自检脚本
├── .github/workflows/       # CI（客户端、网关、依赖许可证检查）
├── LICENSE                  # 双许可总说明 + 商标声明
├── LICENSE-APACHE           # Apache 2.0 全文
├── LICENSE-COMMERCIAL       # 商业许可协议
├── NOTICE                   # 第三方依赖与许可证清单
├── CLA.md                   # 贡献者许可协议
├── CODE_OF_CONDUCT.md       # 行为准则
├── SECURITY.md              # 安全漏洞披露策略
├── CONTRIBUTING.md          # 贡献指南
└── CHANGELOG.md             # 更新日志
```

## 快速开始（纯本地，无需任何后端）

1. 在任一厂商开通 OpenAI 兼容 API 并获取 Key，或本机安装 [Ollama](https://ollama.com) 后
   `ollama pull qwen2.5:7b-instruct`。
2. 启动客户端，首启进入「模型服务」引导，选择模板：
   - 阿里云百炼：`https://dashscope.aliyuncs.com/compatible-mode/v1`
   - 火山方舟：`https://ark.cn-beijing.volces.com/api/v3`（模型名填接入点 `ep-xxx`）
   - DeepSeek：`https://api.deepseek.com/v1`
   - Ollama：`http://127.0.0.1:11434/v1`（免 Key）
3. 填入 API Key 与模型名，「测试连接」通过后保存即可开始对话 / Agent。
4. 所有配置与历史保存在本机；无 provider 时客户端引导配置，不会发起任何公网请求。

## 可选：自托管模型网关

```bash
cd deploy/gateway
cp .env.example .env        # 填入厂商 Key，可选设置 GATEWAY_API_KEY
docker compose up -d --build
curl http://127.0.0.1:8080/health
```

客户端新建「自托管网关」provider，地址填 `http://<主机>:8080/v1`。详见
[`deploy/gateway/README.md`](./deploy/gateway/README.md) 与
[`ai-mate-server/README.md`](./ai-mate-server/README.md)。

## 数据与安全

- `providers.json`：模型服务元数据（不含明文 Key）；`provider-secrets.json`：safeStorage 密文；
  `sessions.json`：会话与消息；`audit.jsonl`：本地审计。均位于 Electron
  `userData`（`~/Library/Application Support/WorkBuddy Max/`）。
- API Key 仅在主进程构造请求时解密，不进入渲染进程、日志或审计明文。
- 本地 Agent 工具权限体系（敏感路径拦截、工作区边界、逐项授权）在所有模式下一致生效。
- 安全漏洞披露请遵循 [SECURITY.md](./SECURITY.md)，**勿公开提 Issue**。

## 依赖许可证合规

本项目不包含任何 GPL / AGPL / SSPL 等强 Copyleft 运行时依赖，全部为与 Apache 2.0 兼容的
宽松许可（MIT / BSD / Apache-2.0 / ISC / MPL-2.0 等）。其中 `jszip` 的
`(MIT OR GPL-3.0)` 双许可已明确选择 **MIT 分支**，详见 [`NOTICE`](./NOTICE)。
CI 中的 License Check 工作流会自动拦截强 Copyleft 依赖。

## 验证

```bash
# 客户端（298 个单元/集成测试）
cd ai-mate-mac
npm ci
npm run check
npm run dist      # 产出 release/AI-Mate-6.0.0-share-arm64.dmg 与 .zip

# 可选网关（10 个测试，无需数据库）
cd ../ai-mate-server
mvn test
```

## 贡献

欢迎提交 Issue 与 Pull Request，请先阅读 [CONTRIBUTING.md](./CONTRIBUTING.md) 与
[CLA.md](./CLA.md)。提交贡献即表示你同意以 Apache License 2.0 授权你的代码，
并确认其不含强 Copyleft 依赖与任何密钥。

## 与历史商业版的边界

社区版**不包含**：登录/账号体系、积分计费、商城订单、多租户、SSO/LDAP、运营后台、
服务端知识库/RAG、会议纪要、应用云更新、设备授权、文档水印。模型网关为无状态纯转发，
不含用户与数据库；上述企业能力以独立闭源插件提供。

---

<sub>Copyright (c) 2026 AI Mate · Contact: wellijohn1991@gmail.com ·
「AI Mate」名称与 Logo 为商标，不随 Apache 2.0 授权。</sub>
