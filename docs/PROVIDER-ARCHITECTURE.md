# 模型服务（Provider）架构：直连优先的双模式

本文说明社区版客户端如何在「无后台直连」与「自托管网关」两种模式下工作，以及
Provider 注册表的模块边界、数据流与安全设计。完整改造背景见
[OPENSOURCE-REFACTOR-DESIGN.md](OPENSOURCE-REFACTOR-DESIGN.md)。

## 1. 设计目标

1. **无后端可运行**：不部署任何服务进程，客户端直接调用厂商 OpenAI 兼容 API 或本地 Ollama。
2. **网关可选且等价**：自托管网关只是一个 OpenAI 兼容 provider，客户端无需为它写专用逻辑。
3. **密钥本地安全**：API Key 经系统密钥箱（macOS Keychain / Electron safeStorage）加密，明文不落盘、不进日志。
4. **复用成熟管线**：通用 `ModelClient`、Agent 编排、工具权限、审计全部保留，差异收敛在「激活 provider 的解析」这一个点。

## 2. 模块组成

```
src/main/providers/
├── types.ts             # 从 shared/provider-types 复用的类型与预置模板
├── provider-store.ts    # 注册表持久化（providers.json）+ 密钥箱（provider-secrets.json）
├── provider-service.ts  # 连通性测试、/models 清单拉取、健康探测
├── provider-ipc.ts      # providers:* IPC 通道
└── migration.ts         # 旧版云端网关 / Ollama 配置的一次性迁移
src/shared/provider-types.ts  # 主进程与渲染层共享类型、Provider 模板、免 Key 判定
src/renderer/components/ProviderPanel.tsx  # 模型服务管理 UI
```

## 3. 核心接缝：注册表 → ModelClient

`agent/model.ts` 的 `ModelClient` 本就是通用 OpenAI 兼容客户端（SSE、工具调用、重试、
reasoning 解析）。改造不重写它，只替换「`ProviderSettings` 从哪来」：

- 旧版：单一 `settings.provider`，被登录态与网关校验锁死。
- 新版：`ProviderStore.resolveActiveSettings()` 从注册表的激活 profile 解析出
  `{ settings: ProviderSettings, apiKey? }`，`modelFactory` 用它构造 `ModelClient`。
- 解析结果同时镜像写回 `settings.provider`，使既有 Agent / 工作流 / 定时任务管线零改动。

直连与网关在数据结构上完全同构：网关就是一个 `kind=gateway`、baseURL 指向自托管服务的 profile。

## 4. 预置 Provider 模板

| kind | Base URL | Key | 模型名 |
|---|---|---|---|
| `dashscope` 百炼 | `https://dashscope.aliyuncs.com/compatible-mode/v1` | 必填 | `qwen-plus` 等 |
| `volcengine` 火山方舟 | `https://ark.cn-beijing.volces.com/api/v3` | 必填 | 接入点 `ep-xxx` |
| `deepseek` | `https://api.deepseek.com/v1` | 必填 | `deepseek-chat` / `deepseek-reasoner` |
| `tencent` 腾讯云（混元 TokenHub） | `https://tokenhub.tencentmaas.com/v1` | 必填 | `hy4` / `hy4-flash` / `hy3` |
| `moonshot` Kimi（月之暗面） | `https://api.moonshot.cn/v1` | 必填 | `kimi-k3.1-pro` / `kimi-k3` |
| `zhipu` 智谱 AI（BigModel） | `https://open.bigmodel.cn/api/paas/v4` | 必填 | `glm-5.3` / `glm-4.6` |
| `minimax` MiniMax | `https://api.minimaxi.com/v1` | 必填 | `MiniMax-M3.1-Flash` / `MiniMax-M3` |
| `qianfan` 百度智能云（千帆） | `https://qianfan.baidubce.com/v2` | 必填 | `ernie-5.1` / `deepseek-v4.1-flash` |
| `huaweicloud` 华为云（MaaS） | `https://api.modelarts-maas.com/openai/v1` | 必填 | `openpangu-2.1-pro` / `glm-5.3` |
| `xiaomi` 小米（MiMo） | `https://api.xiaomimimo.com/v1` | 必填 | `mimo-v2.6-pro` / `mimo-v2.6-flash` |
| `ollama` | `http://127.0.0.1:11434/v1` | 免 Key | 本地模型名 |
| `gateway` | 自托管地址，如 `http://127.0.0.1:8080/v1` | 可选 | 网关声明的别名 |
| `openai-compatible` | 任意 OpenAI 兼容端点 | 可选 | 自定义 |

`isKeylessAllowed(kind, baseURL)` 判定本机回环 / Ollama 可免 Key；其余云端服务强制要求 Key。

## 5. 持久化与安全

| 文件（userData） | 内容 | 安全 |
|---|---|---|
| `providers.json` | provider 元数据、模型清单、激活 id、`hasApiKey` 标记 | 0600，不含明文 Key |
| `provider-secrets.json` | `provider:<id>` → safeStorage 密文 | 0600，离开本机密钥箱无法解密 |
| `settings.json` | 激活 provider 的运行时镜像与其他偏好 | 0600 |
| `sessions.json` | 会话与消息（本地持久化，删后台不丢历史） | 0600 |
| `audit.jsonl` | 本地审计（provider 增删改、切换、测试） | 参数脱敏 |

- 明文 Key 只在主进程构造 `ModelClient` 或连通性测试时短暂存在，不经过 contextBridge 下发渲染层。
- 渲染层编辑 provider 时，Key 仅通过 IPC 入参临时传入主进程写入密钥箱；界面永不回显明文。
- 旧 `apiKeyEncrypted` 字段保留为兼容占位但不再写入。

## 6. 旧配置迁移（幂等）

`migrateLegacyProviders` 在注册表为空时执行一次：

- 旧 `settings.json.provider`（AI-Mate 网关，含旧密文）→ `kind=gateway` profile，
  旧 Key 经同一 safeStorage 身份解密后重新加密到新密钥箱条目；解密失败则保留 profile 但标记无 Key，引导重填。
- 旧 `offline-settings.json` 的 Ollama 配置 → `kind=ollama` profile。
- 已存在 provider 时直接跳过，保证不重复迁移。

## 7. IPC 与渲染层

`window.desktop` 暴露的模型服务能力（见 preload 与 `DesktopAPI`）：

| 通道 | 能力 |
|---|---|
| `providers:templates` | 预置模板 |
| `providers:list` / `active` | 列表 / 当前激活 |
| `providers:create` / `update` / `delete` | 增删改（Key 经密钥箱） |
| `providers:set-active` / `set-active-model` | 切换激活 provider / 模型 |
| `providers:test` | 草稿连通性测试（最小对话） |
| `providers:fetch-models` | 拉取上游 `/v1/models`，不支持时降级手填 |
| `providers:probe` | 已保存 profile 的健康探测 |

首启无 provider 时，App 弹出模型服务引导（`ProviderPanel`），未配置前对话入口提示去配置。

## 8. 与旧离线引擎的区别

旧 `src/main/offline/` 是 Ollama 专项实现（健康轮询、四档降级、本地 RAG/向量库、任务调度）。
新版移除了知识库/RAG/降级体系，把「用哪个模型」统一为 Provider 注册表：

- Ollama 不再是独立引擎，而是一个免 Key 的通用 provider；
- 不再有 `full/local-llm/local-cpu/restricted` 层级，只通过连通性测试/探测给出「可用/不可用」与可诊断错误；
- 模型来源可以是任意云端 OpenAI 兼容服务，而非只有网关或 Ollama。

## 9. 验证

```bash
cd ai-mate-desktop
npm run test                 # 含 provider-store 与直连链路（本地 mock OpenAI 服务）测试
npm run smoke                # Electron 真机冒烟：无登录门、bootstrap 返回 providers、app-shell 渲染
```

直连链路测试用零依赖的 Node HTTP mock 验证非流式、SSE 流式聚合、`/models` 拉取与 401 诊断，
不依赖任何后台进程或真实厂商 Key。
