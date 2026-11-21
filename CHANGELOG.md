# 更新日志（Changelog）

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 规范，
版本号参考 [语义化版本](https://semver.org/lang/zh-CN/)。

## [6.0.0-share] — 2026

### 概览

6.0.0 是面向开源社区的重大架构版本，从「依赖登录与后台」转为**直连优先（direct-first）的
Open Core 双许可工作台**。客户端无需登录、无需后端即可完整运行；自托管模型网关为可选组件。

### 新增（Added）

- **模型服务 Provider 注册表**：内置阿里云百炼、火山方舟、DeepSeek、本地 Ollama、
  自托管网关、自定义 OpenAI 兼容端点六套模板，支持多 provider、多模型管理。
- **双模式接入**：直连模式（客户端直连厂商 / Ollama，零后端）与网关模式
  （客户端 → 无状态 AI Mate Gateway → 厂商），两者共用同一套 Provider 抽象。
- **本地密钥安全**：API Key 经 macOS Keychain（Electron safeStorage）加密，
  密文单独存放于 `provider-secrets.json`，明文不进日志、不下发渲染进程。
- Provider 连通性测试、`/v1/models` 清单拉取、健康探测与一键设为使用。
- 首启模型服务引导（Onboarding）与无 provider 时的空状态引导。
- 可选模型网关：无状态 Spring Boot 代理，OpenAI 兼容、SSE 流式逐块透传、
  可选静态 Bearer Key（常量时间比较）、全开放 CORS、`/health` 零依赖检查。
- 全套开源治理文件：双许可声明、NOTICE、CLA、行为准则、安全策略、GitHub Actions。

### 变更（Changed）

- 模型来源从单一登录网关锁定，改为可自由配置的 Provider 注册表；
  `ModelClient` 与 Agent 工具管线保持不变，差异收敛在激活 provider 的解析。
- UI 视觉升级：统一设计 Token（语义色、阴影层级、圆角）、品牌化首启引导、
  模板卡片语义配色、模型切换器分组与彩色标识、侧边栏模型状态卡片。
- 上游配置改为 `application.yml` 声明 + 环境变量注入，彻底去除数据库配置。
- 版本号采用 `-share` 后缀标识开源分享构建。

### 移除（Removed）

- 登录 / 注册 / 账号体系、JWT 与会话有效期守卫。
- 账户中心、积分计费、商城订单、免费试用等商业化前台能力（转为独立闭源插件，不在本仓库）。
- 服务端知识库 / RAG、会议纪要、SkillHub 云市场、应用云更新（electron-updater）。
- 旧版 `src/main/offline/` 专项离线引擎（Ollama 降级为通用 provider，四档降级体系移除）。
- 后台的 MySQL、Redis、MyBatis、Spring Security、对象存储、定时调度等依赖。
- 物理删除 `ai-mate-pc`、Vue 网关控制台、`ai-mate-knowledge-base` 模块。

### 安全（Security）

- 全量依赖许可证审计，确认无 GPL / AGPL / SSPL 强 Copyleft 运行时依赖；
  `jszip` 的 `(MIT OR GPL-3.0)` 双许可明确选择 MIT 分支，详见 `NOTICE`。
- 所有源码添加统一版权与商标声明头部。
- 网关默认仅绑定 `127.0.0.1`，对外暴露时强制建议设置 `GATEWAY_API_KEY` 与 HTTPS。

### 测试（Tests）

- 客户端 298 个单元 / 集成测试全部通过，新增 Provider 注册表与本地 mock 直连链路测试
  （覆盖非流式、SSE 流式聚合、`/models` 拉取、401 诊断、旧配置迁移）。
- 模型网关 10 个 JUnit 测试（转发、SSE 透传、鉴权、CORS、健康检查），无需外部服务。
- Electron 真机冒烟验证：无登录门、bootstrap 返回 providers、应用骨架正常渲染。

### 打包（Packaging）

- 产物：`AI-Mate-6.0.0-share-arm64.dmg` / `.zip`（Apple Silicon，ad-hoc 签名）。
- ad-hoc 签名首次打开需在「系统设置 → 隐私与安全性」允许；正式分发建议配置 Developer ID 并公证。

## [5.6.0] 及更早

历史商业版本，包含登录、后台服务、服务端知识库与会议纪要等能力，已停止维护，
不在本开源仓库的支持范围内。
