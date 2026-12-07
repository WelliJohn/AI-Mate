# 社区开源版交付清单（VERSION-DELIVERY）

版本目录：`01-community-core/`　当前版本：**1.6.6**
交付形态：本地优先的 Electron 客户端（直连优先，macOS + Windows 同源）+ 可选的无状态模型网关
许可模式：**Open Core 双许可 —— Apache License 2.0 + 商业许可（二选一）**

## 1. 架构总览

| 模块 | 形态 | 是否需要后端 |
|---|---|---|
| `ai-mate-mac` | 跨平台 Electron 客户端（React 19 + Electron 45，macOS / Windows） | 否，可独立运行 |
| `ai-mate-server` | 无状态 OpenAI 兼容模型网关（Spring Boot，无 DB/Redis/登录） | 可选 |
| `deploy/gateway` | 网关单容器 Docker Compose | 可选 |

两种模型接入方式在客户端是同一套 Provider 抽象：

- **直连模式**：客户端直连阿里云百炼 / 火山方舟 / DeepSeek / 腾讯云 / Kimi / 智谱 / MiniMax /
  百度智能云 / 华为云 / 小米 / 本地 Ollama / 任意 OpenAI 兼容端点。
- **网关模式**：客户端把自托管 AI Mate Gateway 当作一个普通 provider 接入。

## 2. 已剥离 / 闭源化的能力

| 域 | 处理方式 |
|---|---|
| 登录 / 注册 / JWT / 会话守卫 | 开源仓库移除，企业鉴权授权改由**独立闭源插件**提供（不在本仓库） |
| 积分计费 / 商城 / 订单 / 试用 | 移除；商业化能力闭源插件化 |
| 多租户 / SSO / LDAP / 设备授权 / 水印 | 不在开源核心，归商业版 |
| 服务端知识库 / RAG / 向量库 | 整体移除（旧 `ai-mate-knowledge-base` 已删除） |
| 会议纪要 | 服务端版本整体移除；客户端重新实现为本地优先（录音 → ASR → 模型生成纪要，音频/文稿全在本机） |
| SkillHub 云市场 / 应用云更新 | 移除；技能改为纯本地导入，更新改为发版分发 |
| 旧 offline 四档降级引擎 | 移除；Ollama 降级为通用 provider，模型来源统一为 Provider 注册表 |
| 网关的 MySQL / Redis / MyBatis / Spring Security | 移除；网关变为配置文件驱动的纯转发代理 |

## 3. 开源核心保留的能力

- 对话 / Agent / 工具调用，统一工具权限（deny/allow/ask）、沙箱与本地审计。
- 模型服务 Provider 注册表：多 provider、多模型、连通性测试、`/v1/models` 拉取、健康探测。
- 本地密钥安全：macOS Keychain（safeStorage）加密，密文独立文件，明文不进日志/渲染层。
- 本地日志：落盘前统一脱敏并经 AES-256-GCM 逐行加密（密钥 0600、文件轮转），全局异常
  （uncaughtException / unhandledRejection）同样只入加密日志；IPC 全通道主框架来源守卫与
  preload 推送通道白名单。
- 文档导出：Word（PDF/PPT 同源）跨平台中文字体栈、AUTO 比例行距、Markdown 原生渲染；
  PDF 真表格/配图/页码/截断提示；PPT 设计令牌化、无假图表、章节分隔页与数据表格页。
- 本地优先存储：会话、工作流、定时任务、技能、MCP 连接、审计全部落本机 userData。
- 工作流、定时任务（邮件/钉钉/飞书推送）、AI 团队、本地技能、MCP 应用连接。
- 会议纪要：麦克风实时转写 / 音频上传归一化、五种 ASR 服务模板、简洁 / 正式双版纪要、
  编辑与导出，音频与纪要全部落本机。
- 文生视频：通义万相 / 火山方舟 Seedance，异步任务轮询、自动下载、预览、重命名与导出。
- 可选模型网关：OpenAI 兼容、SSE 透传、可选静态 Bearer Key、CORS、健康检查。

## 4. 许可与商标

- 根目录 `LICENSE` 为双许可总说明；`LICENSE-APACHE` 为 Apache 2.0 全文；
  `LICENSE-COMMERCIAL` 为商业许可协议。
- 所有源码文件含统一版权头部，联系邮箱 `wellijohn1991@gmail.com`。
- 「AI Mate」名称与 Logo 是商标，**不在 Apache 2.0 授权范围**，衍生版本须独立命名并声明关系。
- 依赖许可证清单与 GPL 规避说明见 `NOTICE`；CI 的 License Check 自动拦截强 Copyleft 依赖。

## 5. 验证方式

```bash
# 客户端：lint + 类型检查 + 单元测试（按平台守卫跳过少量用例）+ 双平台构建
cd ai-mate-mac && npm ci && npm run check

# 冒烟自检（electron . --smoke-test）与升级包 SHA-512 清单校验
cd ai-mate-mac && npm run smoke && npm run release:verify

# 可选网关：10 个测试（转发/SSE/鉴权/CORS/health），无需数据库
cd ai-mate-server && mvn test

# 一键自检
./scripts/self-check.sh
```

## 6. 交付物

- macOS 安装包：`ai-mate-mac/release/AI-Mate-1.6.6-arm64.dmg` / `-x64.dmg` 与同名 `.zip`
  （当前为 ad-hoc 签名预览版：应用内只检查更新并引导手动下载，退出时不会自动安装；正式分发建议 Developer ID 签名 + 公证）。
  `resources/vision-ocr` 为 arm64 + x86_64 通用二进制（最低 macOS 13），两个架构均支持本机 OCR。
- Windows 安装包：`AI-Mate-Setup-1.6.6-x64.exe`（NSIS）、`AI-Mate-Portable-1.6.6-x64.exe`
  （绿色版）、Windows on ARM 的 `-arm64.exe`；更新清单 `latest.yml`。
  1.6.6 修复了缺少 `@napi-rs/canvas` 二进制时 `DOMMatrix is not defined` 导致的启动崩溃，
  Windows 产物与本清单一致；实际产物以 `release-client-windows.yml` 发布为准。
- 应用内自动更新元数据：macOS `latest-mac.yml`、Windows `latest.yml`（含 SHA-512）。
- 网关可执行包：`ai-mate-server/target/ai-mate-core.jar`（可独立 `java -jar` 运行）。
- 全套仓库治理文件：README、LICENSE(-APACHE/-COMMERCIAL)、NOTICE、CLA、CONTRIBUTING、
  CODE_OF_CONDUCT、SECURITY、CHANGELOG、.gitignore、GitHub Actions。
