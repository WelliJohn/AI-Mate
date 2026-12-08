# 贡献指南（Contributing to AI Mate Community Core）

感谢你对 AI Mate 的关注！本文说明如何参与开源核心的开发、提 Issue 与提交 Pull Request。

## 行为准则

参与本项目即表示你同意遵守 [Code of Conduct](./CODE_OF_CONDUCT.md)。请保持友善、专业与尊重。

## 许可与署名

- 本仓库采用 **Apache License 2.0 + 商业许可**的双许可模式，详见 [`LICENSE`](./LICENSE)。
- 你提交的贡献将在 Apache License 2.0 下被收录；提交 PR 即表示你确认拥有相应版权，
  并同意以该许可授权你的贡献。
- 所有新增/修改的源码文件**必须包含统一版权头部**（见下）。
- 「AI Mate」名称与 Logo 是商标，贡献者不得在衍生命名中冒用，详见 LICENSE 的商标声明。

### 源码版权头模板

```
/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */
```

Shell / YAML 使用 `#` 注释形式，HTML 使用 `<!-- -->` 形式，内容与上保持一致。

## 开发环境

| 组件 | 版本 |
|---|---|
| Node.js | ≥ 22.12 |
| JDK | 11（仅构建可选网关时需要） |
| Maven | 3.8+ |
| 操作系统 | macOS（客户端主交付） |

```bash
# 客户端
cd ai-mate-desktop
npm ci
npm run check      # lint + 类型检查 + 单元测试 + 构建，提交前必须通过

# 可选模型网关
cd ai-mate-server
mvn test
```

## 仓库结构

```
ai-mate-desktop/        # macOS Electron 客户端（React + TypeScript）
  src/main/providers/   # 模型服务注册表（直连/网关双模式核心）
  src/shared/           # 主进程与渲染层共享类型
  src/renderer/         # 渲染层 UI
ai-mate-server/     # 可选无状态模型网关（Spring Boot，无 DB/登录）
deploy/gateway/     # 网关容器化部署
docs/               # 架构与构建文档
```

## 提交规范

采用简洁的 Conventional Commits 风格：

- `feat:` 新功能
- `fix:` 缺陷修复
- `refactor:` 重构（不改变外部行为）
- `docs:` 文档
- `test:` 测试
- `chore:` 构建 / 工具链 / 杂项
- 破坏性变更在描述中标注 `BREAKING CHANGE:`

提交信息建议使用中文或英文，保持标题简洁（≤ 72 字符）。

## Pull Request 流程

1. Fork 仓库并基于最新 `main` 创建特性分支：`feat/xxx`、`fix/xxx`。
2. 本地完成开发，确保 `npm run check`（客户端）与 `mvn test`（网关，如涉及）全部通过。
3. 为新逻辑补充单元测试；UI 变更请附截图或说明。
4. 填写 PR 模板中的变更说明、测试方式与兼容性影响。
5. 等待维护者评审，根据反馈更新；CI 通过后才会合并。

## 代码质量要求

- TypeScript 严格模式零类型错误，ESLint 零警告（`--max-warnings=0`）。
- 不得引入 GPL / AGPL / SSPL 等强 Copyleft 依赖；新增依赖前在 PR 中说明其许可证。
- 密钥、令牌不得写入代码或日志；模型 Key 一律经系统密钥箱（safeStorage）保存。
- 保持本地优先：核心功能不得强依赖远端后台，禁止重新引入登录门或服务端强耦合。

## Issue 与安全问题

- 普通缺陷与需求请使用 Issue 模板并提供复现步骤、环境与日志。
- **安全漏洞请勿公开提 Issue**，按 [SECURITY.md](./SECURITY.md) 私下披露。

## 文档

涉及架构、配置或交互变更时，请同步更新 `docs/` 与 `README.md`，保持文档与实现一致。
