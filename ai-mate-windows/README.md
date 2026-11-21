# AI Mate Windows（已重新同源）

> **状态说明（6.0.0 开源重构）**：Windows 版本已并入 `ai-mate-mac/` 单一源码基线，通过
> 平台抽象层 `ai-mate-mac/src/main/platform/` 与 macOS 共用同一套 TypeScript 代码，
> **本目录为重构前 4.6.0 旧基线，已废弃、不再维护、不可编译**，保留仅作历史参考。

## 现在如何构建 Windows 版

所有 Windows 能力都在 `ai-mate-mac/` 内实现，无需本目录：

```bash
cd ai-mate-mac
npm ci
npm run check       # 含 windows-latest CI 门禁
npm run dist:win    # 产出 NSIS 安装包 + portable 绿色版（release/*.exe）+ latest.yml
```

建议直接在 Windows 机器或 GitHub Actions（`.github/workflows/release-client-windows.yml`，
`windows-latest` runner）上构建。

## 平台差异落点（均在 ai-mate-mac/src/main/platform/）

| 能力 | macOS | Windows |
|---|---|---|
| 命令隔离 | Seatbelt（sandbox-exec）内核沙箱 | 白名单 + 工作区边界 + `shell:false` 参数化执行（无免驱动内核沙箱） |
| 本机 OCR | 随包 Vision（Swift） | 内置 Windows.Media.Ocr（WinRT，PowerShell 调用） |
| 图像转码 | sips | 纯 JS jimp |
| 遗留文档 | textutil | 纯 JS RTF/ODT 解析 |
| Shell | zsh/bash | PowerShell / pwsh |
| 密钥加密 | Keychain（safeStorage） | DPAPI（safeStorage，自动适配） |
| 打包 | dmg/zip | NSIS .exe + portable .exe |

> 旧的逐字节同步离线引擎已被该平台抽象层取代；Provider 注册表、Agent 管线、UI、文档生成等
> 全部跨平台共用，无重复代码。
