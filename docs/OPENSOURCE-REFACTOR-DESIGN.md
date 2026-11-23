# 开源重构设计：直连优先的双模式模型工作台

> 目标：剥离登录与一切后台强依赖，系统只保留「模型」这一条核心能力，支持两种等价工作模式：
> 1. **直连模式（默认，零后端）**：客户端本地配置阿里云百炼 / 火山方舟 / DeepSeek / 腾讯云 / Kimi / 智谱 / MiniMax / 百度千帆 / 华为云 / 小米等云端厂商、本地 Ollama、任意 OpenAI 兼容端点，Key 经系统密钥箱加密存本机，无后台、无网关也能完整运行；
> 2. **网关模式（可选）**：客户端把请求发往自托管网关（LiteLLM），由网关统一管理多个厂商 Key 与路由，适合团队/企业统一出口。
>
> 知识库整体移除；Ollama 不再是独立引擎，降级为通用 Provider 的一个预置模板。

---

## 1. 现状盘点（调研结论）

| 组件 | 现状 | 处置 |
|---|---|---|
| `ai-mate-server`（Java/Spring Boot 2.7，21 张表） | RuoYi 式登录/JWT/Redis + 会话/审计/会议 + 内嵌 OpenAI 网关 + 网关管理面；模型 Key 存 MySQL（AES-GCM） | **移除**（网关改由 LiteLLM 独立承担） |
| `ai-mate-gateway`（Vue3 配置台 SPA） | 仅 admin 登录，复用 Server `/login` 与 `/gateway/admin/**` | **移除**（改为 LiteLLM 声明式 YAML，不再需要 Web 控制台） |
| `ai-mate-knowledge-base`（Java+Python+Qdrant+MySQL） | 服务端 RAG，重依赖 | **移除**（用户明确不要知识库） |
| `ai-mate-pc`（Vue3 Web 工作台） | 全站 JWT 路由守卫，强登录 | **移除**（聚焦 Electron 客户端） |
| `ai-mate-mac`（Electron，React 19，v5.6.0） | 模型链路被 `assertAiMateSession`/`assertAiMateGatewayProvider` 锁死为单一网关；登录页/账户中心/云文档/会议/云更新齐全；离线引擎完整但**无 UI 接线** | **主战场，深度重构** |
| `ai-mate-windows`（v4.6.0，落后 mac 一个大版本） | 同源分叉，缺会议/会话守卫/更新体系等 20 个文件 | 本次以 mac 交付为准，后续从 mac 重新同源 |
| 客户端 `sessions.json`（本地 store.ts） | 聊天会话/消息**本来就本地持久化**于 userData | 保留，删后台不丢历史 |
| 客户端 `src/main/offline/*`（11 文件） | Ollama 专项：探测/拉取/四档降级/本地 RAG/向量库/调度 | **拆解**：RAG/向量/BM25/切片删除；Ollama 并入通用 Provider；降级/装配由 Provider 注册表取代 |

### 登录耦合点（客户端，删除目标）
- 守卫：`services/ai-mate.ts` 的 `assertAiMateSession` / `assertAiMateGatewayProvider`；调用点 `services/ipc.ts`（8 处）+ `main/index.ts`（1 处）。
- 登录与账户：`pages/LoginPage.tsx`、`components/AccountCenter.tsx`（含套餐/订单）、`components/SessionExpiredDialog.tsx`、`services/session-guard.ts`、微信登录（ai-mate.ts 内 wechat 系列）、3 个 e2e 脚本。
- 云端模型锁定：`model:test`/`settings:save` IPC 内的网关 provider 强制校验（ipc.ts:91/155/284/452-453）。
- 后台耦合页面：云文档（knowledge*）、会议纪要（meeting*，仅 mac）、SkillHub 云端拉取（skillhub.ts）、auto-updater 指向 `localhost:8080/updates`。

---

## 2. 目标架构

```
┌─────────────────────────────────────────────────────────────┐
│                    AI Mate 客户端（Electron）                 │
│                                                               │
│  渲染层 React：工作台 / Agent / 工作流 / 定时 / 技能 / 设置     │
│                          ▲ IPC                                 │
│  主进程：                                                     │
│   ┌───────────────────────────────────────────────┐          │
│   │  Provider 注册表（新，唯一模型入口）             │          │
│   │  providers.json（userData）+ 系统密钥箱加密 Key  │          │
│   │  预置模板：百炼/火山/DeepSeek/Ollama/通用OpenAI  │          │
│   └───────────────┬───────────────────┬───────────┘          │
│                   │ 直连              │ 网关地址               │
│        ┌──────────▼─────────┐   ┌─────▼──────────────┐        │
│        │ 厂商 OpenAI 兼容 API │   │ 自托管 LiteLLM 网关  │        │
│        └────────────────────┘   └────────────────────┘        │
│   本地 Agent 编排 / 工具 / 权限(deny/allow/ask) / 本地审计      │
│   本地存储：sessions.json / providers.json / audit.jsonl       │
└─────────────────────────────────────────────────────────────┘
        直连模式：无任何后端进程，开箱即用
        网关模式：仅需一个 LiteLLM 容器（可选，无登录、无 DB）
```

核心原则：**模型客户端不重写**。现有 `agent/model.ts` 的 `ModelClient` 本就是通用 OpenAI 兼容实现，且对 localhost/ollama 豁免 API Key。改造只动「装配层」——把被网关锁死的单一 provider，换成可由用户配置的 **Provider 注册表**，直连与网关在数据结构上完全等价（网关就是一个 baseURL 指向 LiteLLM 的特殊 provider）。

---

## 3. 核心设计：Provider 注册表（替代离线引擎 + 云端锁定）

### 3.1 数据结构（新增 `src/main/providers/types.ts`）

```ts
type ProviderKind = 'dashscope' | 'volcengine' | 'deepseek' | 'ollama' | 'openai-compatible' | 'gateway';

interface ProviderProfile {
  id: string;                    // uuid
  name: string;                  // 用户可命名，如「我的百炼」
  kind: ProviderKind;
  baseURL: string;               // OpenAI 兼容 /v1 根地址
  apiKey?: string;               // 存系统密钥箱，不落明文；ollama 可空
  models: ModelProfile[];        // 该 provider 下的模型清单
  defaultModelId?: string;
  timeoutSeconds?: number;
  createdAt: number;
  updatedAt: number;
}

interface ModelProfile {
  id: string;                    // 实际请求用的 model 名/接入点 ID
  label: string;                 // 展示名
  contextWindow?: number;
  maxOutputTokens?: number;
  supportsVision?: boolean;
  supportsToolCalls?: boolean;
  stream?: boolean;              // 默认 true
}
```

### 3.2 预置模板（用户选模板后只需填 Key 和模型名）

| kind | baseURL 模板 | API Key | 模型名示例 |
|---|---|---|---|
| `dashscope` 阿里云百炼 | `https://dashscope.aliyuncs.com/compatible-mode/v1` | 必填 | `qwen-plus`、`qwen-max`、`qwen-turbo` |
| `volcengine` 火山方舟 | `https://ark.cn-beijing.volces.com/api/v3` | 必填 | 接入点 ID（`ep-xxx`）或模型 ID |
| `deepseek` | `https://api.deepseek.com/v1` | 必填 | `deepseek-chat`、`deepseek-reasoner` |
| `ollama` | `http://127.0.0.1:11434/v1` | 免 Key | `qwen2.5:7b-instruct` |
| `openai-compatible` | 用户填 | 选填 | 用户填 |
| `gateway` | 自托管 LiteLLM 地址，如 `http://192.168.x.x:4000/v1` | 网关 master key（可空） | 网关里配置的 model_name |

### 3.3 持久化与安全
- 配置（除 Key）：`userData/providers.json`，原子写，结构与现有 store 一致。
- API Key：复用现有 `services/safe-vault.ts`（mac 走 Keychain），以 `provider:<id>` 为条目名加密存储；`providers.json` 只存非密元数据，Key 永不下发渲染进程、永不进日志/审计明文。
- 迁移：首次启动若检测到旧 `settings.json` 的云端网关配置，自动转换为一个 `kind=gateway` 的 profile；检测到旧 `offline-settings.json` 的 Ollama 配置，转换为 `kind=ollama` profile。

### 3.4 服务与 IPC（新增 `src/main/providers/`）
- `provider-store.ts`：CRUD、设默认、启用/停用、Key 加解密、迁移。
- `provider-health.ts`：轻量连通性探测（`GET /models` 或一次最小 chat），替代旧 offline 健康轮询与四档降级；只分「可用 / 不可用」两态，失败给出可诊断错误。
- `provider-factory.ts`：把选中 profile 解析为 `ModelClient` 需要的 `ProviderSettings`（baseURL/apiKey/model），供 `modelFactory` 调用，**取代** `offlineMode.resolveProvider()`。
- IPC（preload 暴露 `window.desktop.providers.*`）：`list/get/create/update/delete/setDefault/testConnection/fetchModels`。

### 3.5 旧 offline 模块处置
- 删除：`embedding.ts`、`chunker.ts`、`bm25.ts`、`vector-store.ts`、`local-rag.ts`、`planner.ts`、`ollama-client.ts`、`degradation.ts`、`offline-ipc.ts`、`types.ts`、`offline-mode.ts` 整体移除（本地 RAG/向量/四档降级/任务调度随知识库一起下线）。
- 其中 `planner.ts` 的本地 Agent 任务队列若被工作流/定时任务复用，则评估保留为独立 `services/task-queue.ts`（实现阶段确认引用后决定）。
- 同步删除 `tests/offline/`，新增 `tests/providers/provider-store.test.ts`（注册表 CRUD、Key 隔离、迁移、模板解析，纯 Node test runner）。

---

## 4. 客户端改造清单（ai-mate-mac）

### 4.1 主进程：拆除登录与云端锁定
| 文件 | 动作 |
|---|---|
| `services/ai-mate.ts` | 删除登录/JWT/微信/试用/商城订单/`assertAiMateSession`/`assertAiMateGatewayProvider`；保留其中可复用的 HTTP/SSE 请求工具（迁移为通用 `services/http.ts`） |
| `services/ipc.ts` | 移除 8 处登录守卫与网关 provider 强制校验；`model:test`、`settings:save` 改为接受任意 provider profile；删除账户/试用/订单相关 IPC |
| `main/index.ts` | 移除启动登录门、`sessionGuard`、401 处理、auto-updater 接线、knowledge/meeting IPC 注册；改为注册 providers IPC，默认选中第一个可用 provider |
| `services/session-guard.ts`、`meeting*.ts`、`knowledge*.ts`、`skillhub.ts`、`auto-updater.ts`、`release-check.ts`、`update-feed.ts`、`signature.ts` | 删除 |
| `agent/model.ts` | 保留通用 OpenAI 客户端；去掉仅服务于云端的内容审核/重试里耦合后台的分支（传输重试保留），免 Key 逻辑从「名称含 ollama」改为「kind=ollama 或 apiKey 为空且 localhost」 |
| `services/store.ts` | 保留（sessions/设置本地持久化）；新增 providers.json 读写或独立 ProviderStore |
| `services/safe-vault.ts` | 保留并复用于 provider Key 加密 |

### 4.2 渲染层：去登录、加 Provider 管理 UI
| 文件/视图 | 动作 |
|---|---|
| `pages/LoginPage.tsx`、`components/AccountCenter.tsx`、`SessionExpiredDialog.tsx` | 删除；App 启动不再有登录门，直接进工作台 |
| `App.tsx` | 移除登录态/账户中心/会话失效/模型不可用占位里的后台分支；新增「未配置任何 provider」引导页（跳设置） |
| **新增 `pages/ProvidersPage.tsx` + `components/providers/*`** | Provider 列表、新增/编辑（选模板→填名称/baseURL/Key/模型）、连通性测试、拉取模型清单（`/models`）、设默认、删除；Key 输入框掩码、永不回显明文 |
| `components/ModelSwitcher.tsx` | 数据源从 `cloud.models` 改为本地 ProviderStore：按 provider 分组列出模型，切换默认模型 |
| `pages/SettingsPage.tsx` | 「离线模式」tab 替换为「模型服务（Providers）」tab（或独立页）；保留基础/连接(MCP)/安全/关于 |
| `pages/MeetingsPage.tsx`、`pages/CloudDocsPage.tsx`、云文档/会议相关组件与 CSS | 删除（强后台依赖，本次开源范围外） |
| 工作流/定时/技能/Agent 团队/文件/连接 | 保留（纯本地）；移除其中「运行前查登录态」判断，改为「检查是否有可用 provider」 |
| 技能中心 SkillHub 云端市场入口 | 移除云端拉取，保留本地技能/导入（bundled-skills、skill-import 保留） |

### 4.3 首启体验
首次启动无 provider → 全屏引导：「选择模型服务」→ 三张推荐卡片（百炼/火山/DeepSeek）+ Ollama + 自定义/网关 → 填 Key（带各厂商申请链接说明）→ 连通性测试通过 → 进工作台。全程可跳过，但未配置时对话入口提示去配置。

---

## 5. 网关模式（可选后端）：瘦身 Java 后台为纯模型代理

**决策：保留 `ai-mate-server`（延续 JVM 技术栈），深度瘦身为无状态模型代理；移除 LiteLLM、Vue 网关台、知识库、PC 工作台。**

### 5.1 瘦身后只做一件事：转发模型请求
- 暴露 OpenAI 兼容端点：`POST /v1/chat/completions`（SSE 流式透传）、`GET /v1/models`（返回配置内模型清单）、`GET /health`。
- 厂商路由来自**配置文件**（不再用 MySQL）：`application.yml` 或独立 `providers.yml` 声明多个上游（baseURL/apiKey/模型别名），Key 支持环境变量占位。
- 用 WebClient 直连厂商 OpenAI 兼容端点（百炼/火山/DeepSeek/Ollama/通用），SSE 原样透传，不再经 LiteLLM。
- 鉴权可选：单个静态 `GATEWAY_API_KEY`（Bearer），不配则本机免鉴权；**无登录、无 JWT、无用户、无角色、无会话、无审计落库**。
- 彻底移除：MySQL/MyBatis、Redis、MinIO、会议/ASR、计费端口、系统配置、API Key 表、管理面 Controller。

### 5.2 代码处置
- 保留重写：`gateway/controller/GatewayController`、`gateway/service/GatewayChatService`；新增 `gateway/upstream/`（配置属性绑定 + 直连 WebClient 转发 + 模型清单聚合）。
- 删除：`aigateway/AiGatewayClient`（LiteLLM 客户端）、`upstream/`（DB 管理面）、`security/*`（JWT/apikey/SecurityConfig，换成可选静态 key 过滤器）、`system/*`、`meeting/*`、`chat/*`、`invocation/*`、`storage/*`、`systemconfig/*`、全部 entity/mapper/xml、`db/aimate.sql`。
- `pom.xml` 去掉 mysql/mybatis/redis/minio，仅留 spring-web/webflux（WebClient reactor）、validation、测试。
- 验收：`mvn test`（MockWebServer 验证转发与 SSE 透传）、`mvn package` 产出可独立 `java -jar` 的 fat jar；`deploy/gateway/docker-compose.yml` 单容器。

### 5.3 客户端接入
新建 `kind=gateway` 的 provider：baseURL=`http://<server>:8080/v1`，apiKey=静态 key（若启用），模型名填配置里的别名。直连与网关在客户端无任何代码差异——网关就是一个 OpenAI 兼容 provider。

---

## 6. 仓库目标结构

```
01-community-core/
├── ai-mate-mac/             # Electron 客户端（主战场，本次交付 Mac 安装包）
├── ai-mate-windows/         # 同源客户端（本次不发版，后续从 mac 重新对齐）
├── ai-mate-server/          # 瘦身后的纯模型代理网关（无登录/无 DB，可选部署）
├── deploy/gateway/          # 网关单容器 compose + .env.example
├── docs/                    # 架构、构建、Provider 配置、网关部署
├── scripts/                 # 构建/自检
├── .github/
└── LICENSE / CONTRIBUTING.md
```
**删除目录**：`ai-mate-gateway/`、`ai-mate-knowledge-base/`、`ai-mate-pc/`，以及 `deploy/` 下的 sql/migrations/asr/mock-llm/ai-gateway(LiteLLM)/旧 compose 与 Python 冒烟脚本。删除前已有 git baseline 兜底。

---

## 7. 测试与验收

1. **单元测试**：新增 Provider 注册表单测（CRUD、Key 加密隔离、模板解析、旧配置迁移、连通性判定）；`npm run test`（vitest）+ lint + typecheck 全绿。
2. **本地 Mock 端到端**：起一个本地 OpenAI 兼容 mock（node http，零外部依赖），分别验证：
   - 直连模式：配置 mock provider → 发对话 → SSE 流式返回 → 工具调用 → 会话落 `sessions.json`；
   - 网关模式：mock 当 LiteLLM → 客户端配 gateway provider → 同样跑通；
   - 无后台/无网关进程时，客户端独立启动、配置、对话全流程可用。
3. **真机冒烟**：`npm run smoke`（Electron smoke-test）验证主进程装配、IPC、窗口加载无异常。
4. 验收矩阵：无 provider 引导 / 直连云端（可选真实 Key 手动验）/ Ollama 免 Key / 网关 / 断网报错可诊断 / Key 不明文落盘。

## 8. 打包交付（Mac）

- 版本升级到 **6.0.0-share**（主版本，标志去后台架构；`-share` 为开源分享标识）；`package.json` 移除 `aimateServerUrl`、更新 description。
- 清理 `test:wechat-e2e/register-e2e/usage-e2e` 等依赖后台的脚本与 `publish.url`（云更新下线，避免客户端访问 8080）。
- `npm ci && npm run check && npm run dist` → 产出 `release/AI-Mate-6.0.0-share-arm64.dmg` 与 `.zip`（arm64，沿用现有 icon/category/entitlements）。
- 验证 dmg 可安装、首次启动引导、配置 mock provider 后对话成功。


