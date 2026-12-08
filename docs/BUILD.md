# 编译指南（社区开源版）

本指南覆盖 macOS 客户端与可选模型网关的构建。所有命令以 `01-community-core/` 为根目录。

## 1. 环境要求

| 组件 | 版本 | 用途 |
|---|---|---|
| Node.js | ≥ 22.12 | Electron 客户端构建与测试 |
| JDK | 11 | 可选模型网关（Spring Boot 2.7） |
| Maven | 3.8+ | 网关构建 |
| Docker + Compose v2 | 24+ | 可选：网关容器化部署 |
| Ollama | 任意近期版本 | 可选：本地模型（免 API Key） |

## 2. macOS Electron 客户端（ai-mate-desktop）

```bash
cd ai-mate-desktop
npm ci
npm run check       # lint + typecheck + 单元测试 + 构建（推荐的全量自检）
npm run pack        # 仅打包目录，快速验证
npm run dist        # 产出 release/AI-Mate-<version>-arm64.dmg 与 .zip
```

### 常用脚本

- `npm run lint`：ESLint（src + tests，零警告门槛）
- `npm run typecheck`：主进程与渲染层两份 tsconfig 类型检查
- `npm run test`：Vitest 单元测试（Provider 注册表、直连链路、Agent、工具、权限等）
- `npm run smoke`：Electron 真机冒烟，验证主进程装配、IPC、窗口加载与无登录门
- `npm run build`：主进程 tsc + 渲染层 vite 产物

### 嵌入式运行时与原生助手

- `resources/builtin-skills` 与 `resources/vision-ocr` 已随源码树提供，无需额外拉取。
- `resources/python` 为可选的本地 Python 运行时，不纳入源码树；需要时通过
  `scripts/fetch-runtime.sh` 拉取（缺失时客户端回退到系统 Python）。
- `resources/vision-ocr` 是 macOS 本机 OCR 助手，必须同时包含 arm64 与 x86_64 切片。
  修改 `resources/vision-ocr.swift` 后运行：

  ```bash
  bash scripts/build-vision-ocr.sh   # 默认按 macOS 13.0 构建通用二进制
  ```

  Release 同时发布 arm64 / x64 安装包，只含单架构会导致另一架构「Bad CPU type」。

## 3. 可选模型网关（ai-mate-server）

网关是无状态的 OpenAI 兼容模型代理，无数据库、无登录、无 Redis。

```bash
cd ai-mate-server
mvn clean test                 # 转发 / SSE 透传 / 鉴权单测，无需外部服务
mvn clean package -DskipTests  # 产物 target/ai-mate-core.jar
java -jar target/ai-mate-core.jar
# 健康检查：curl http://localhost:8080/health -> {"status":"UP"}
```

上游 provider、模型别名与 API Key（环境变量占位）在
`src/main/resources/application.yml` 的 `aimate.gateway` 下配置。容器化见
`deploy/gateway/`。

## 4. 客户端如何接入模型

- **直连（默认）**：客户端「设置 → 模型服务」选模板，填 Base URL / API Key / 模型名，
  测试通过即可，全程不依赖任何后端。
- **网关**：新建「自托管网关」provider，地址 `http://<host>:8080/v1`，模型名填网关声明的别名。

## 5. 常见问题

- **提示「尚未配置模型服务」**：在「设置 → 模型服务」添加一个 provider 并设为使用。
- **云端服务 401/403**：检查 API Key 是否正确、是否过期；Key 存系统密钥箱，可在编辑页重填。
- **Ollama 连接失败**：确认 Ollama 已启动并监听 `127.0.0.1:11434`，且已 `ollama pull` 对应模型。
- **火山方舟模型报错**：模型名需填在线推理接入点 ID（`ep-` 开头）或正确的模型 ID。
- **打包后钥匙串解密失败**：ad-hoc 重打包会改变签名身份，旧密文无法解密，在模型服务编辑页重新填写 Key 即可。
