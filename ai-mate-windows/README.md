# AI Mate Windows（待重新同源）

> **状态说明（6.0.0 开源重构）**：本轮重构以 `ai-mate-mac` 为主交付，引入了直连优先的
> Provider 注册表架构并移除了登录、服务端知识库、会议纪要、云更新等后台强依赖。
> 本 Windows 目录仍停留在重构前的 4.6.0 基线，依赖已被移除的模块（云端登录、offline 引擎等），
> **当前无法直接编译**，暂不随 6.0.0 发版。

后续计划：以重构后的 `ai-mate-mac` 为单一源码基线，按平台差异（沙箱、OCR、内嵌运行时、打包目标
NSIS/portable）重新对齐出 Windows 版本。macOS 与 Windows 的离线引擎此前为逐字节同步的公共层，
重新同源时 Provider 注册表（`src/main/providers/`、`src/shared/provider-types.ts`）可直接复用。

如需 Windows 安装包，请基于 `ai-mate-mac` 的新架构进行平台移植，而非沿用本目录旧代码。
