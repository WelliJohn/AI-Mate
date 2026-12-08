# 更新日志（Changelog）

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 规范，
版本号参考 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### 变更（Changed）

- **客户端目录更名**：`ai-mate-mac/` 重命名为 `ai-mate-desktop/`，与 macOS + Windows
  跨平台定位一致；同步更新 CI/发布工作流、文档与脚本中的全部路径引用（包名 `ai-mate` 不变）。
- **Release 默认正式版**：发布工作流不再把构建标记为 `prerelease`，所有版本默认按正式版
  发布；历史预览版 Release 会在下次发布流程中自动转正并清理预览提示。

## [1.7.0] — 2026-12-07

### 新增（Added）

- **运行中继续输入与待发送队列**：上一轮任务执行期间输入框不再禁用，新消息会进入
  「待发送」列表；本轮任务完成后按顺序自动发送。列表支持逐条移除，自动发送失败时可
  手动重新发送，避免打断当前任务。

## [1.6.6] — 2026-12-07

### 修复（Fixed）

- **修复 Windows 启动崩溃（`DOMMatrix is not defined`）**：pdfjs 在模块顶层构造
  `DOMMatrix`，Windows 安装包缺少 `@napi-rs/canvas` 平台二进制时，主进程一启动即崩溃。
  现在加载 pdf-parse 前先补齐全局 `DOMMatrix`：优先使用原生 canvas，缺失时降级为纯 JS
  矩阵实现；同时把 pdf-parse 改为惰性加载，PDF 解析异常不再影响应用启动。
- **重新发布 Windows 安装包**：x64 / arm64 NSIS 安装包与 x64 绿色版基于 1.6.6 重新构建，
  自动更新清单 `latest.yml` 同步更新。

## [1.6.5] — 2026-12-06

### 修复（Fixed）

- **修复 Windows 单测 `--import` 路径**：`ensure-release` 测试把 Windows 绝对路径直接传给
  Node 的 `--import`，被当成 `c:` 协议，子进程在预加载 mock 前就退出，四个用例全部失败。
  改为 `pathToFileURL()` 生成 `file://` URL，macOS / Windows 行为一致，并在断言失败时输出
  stderr 便于定位。
- **Windows 发布链路继续补齐**：沿用 1.6.4 的 Electron 显式安装与镜像配置，以及
  `AIMATE_UNSIGNED_PREVIEW` 测试隔离；1.6.5 重新发布 Windows x64 / arm64 安装包、
  x64 绿色版与 `latest.yml`。

## [1.6.4] — 2026-12-06

### 修复（Fixed）

- **补齐 Windows 安装包发布**：1.6.3 的 Windows 工作流在单元测试步骤失败，Release 只有
  macOS 产物。1.6.4 修复后重新发布 Windows x64 / arm64 的 NSIS 安装包、x64 绿色版与
  `latest.yml`，两个平台从同一版本恢复完整交付。
- **修复 Windows 单测环境变量污染**：CI job 级的 `AIMATE_UNSIGNED_PREVIEW=1` 会透传给
  `ensure-release` 子进程，导致「默认正式版」用例误判；测试内显式清空该变量，用例只按
  自身参数控制预览模式。
- **修复 Windows 单测 Electron 懒下载失败**：Electron 45 不再在 `npm ci` 时自动下载二进制，
  测试导入 `electron` 时才触发下载；Windows runner 访问 GitHub Releases 超时会让
  `store.test` 直接失败。CI 现在显式执行 `node node_modules/electron/install.js`，并为
  Electron / electron-builder 配置镜像。
- **平台回退更稳健**：缺少 `navigator` 的 Node / CI 环境按 `process.platform` 判定，
  不再固定回退到 `darwin`。

## [1.6.3] — 2026-12-05

### 新增（Added）

- **会议纪要**：新增麦克风录音与音频上传两条入口。录音过程中按语音停顿切段实时转写，
  结束后统一走 ASR 生成精确文稿；上传的 MP3 / M4A / AAC / FLAC / OGG / WebM 在渲染层
  解码并归一化为 16kHz 单声道 WAV。转写完成后由当前模型生成「简洁版 / 正式版」两版纪要，
  支持逐字段编辑、重命名、重试、删除与导出 Markdown；音频与纪要全部落本机 `userData`。
- **语音识别（ASR）服务注册表**：内置阿里云百炼通义千问 ASR、火山引擎豆包语音、讯飞语音听写、
  OpenAI 兼容 / 自托管 Whisper、本地 sherpa-onnx 五种模板，支持连通性测试、模型清单拉取、
  启用/停用与设为默认；API Key / Secret 经系统密钥箱加密。
- **文生视频**：接入通义万相（阿里云百炼）与火山方舟 Seedance，支持提示词、负向提示词、
  比例、分辨率、时长、同步声音与水印参数；异步任务后台轮询，完成后自动下载 MP4 到本机，
  支持预览、重命名、重新生成、导出；应用重启后自动恢复未完成任务。
- **会议 / 视频本地协议**：新增 `aimate-meeting://` 与 `aimate-video://` 特权协议，
  按 Range 流式读取本地音视频，支持拖动进度条，不经过渲染层文件路径。

### 改进（Changed）

- **Windows 与 macOS 功能对齐**：Windows 录音前读取系统麦克风隐私状态并给出对应设置路径；
  会议室权限提示、密钥箱说明、文件管理器名称（Finder / 资源管理器）与未签名更新指引
  全部按平台显示，不再出现 macOS 专属文案。
- **Intel Mac 本机 OCR 修复**：`resources/vision-ocr` 从仅 arm64 改为 arm64 + x86_64
  通用二进制，最低系统版本与 Electron 45 对齐到 macOS 13；新增
  `scripts/build-vision-ocr.sh` 统一重建。Intel Mac 不再因「Bad CPU type」失去本机 OCR。
- **文档与交付清单**：README、CHANGELOG、VERSION-DELIVERY、BUILD 与 NOTICE 同步
  1.6.3 的能力、产物与随包第三方技能许可说明。

### 修复（Fixed）

- **修复 Windows 视频页文案**：「在访达中显示」改为按平台显示「在资源管理器 / 文件管理器中显示」。
- **修复凭证失效提示跨平台文案**：模型、ASR、视频与全局横幅不再把所有平台都描述成「钥匙串变化」。
- **修复 Windows 麦克风已拒绝时无提示**：系统隐私状态为 denied / restricted 时直接返回失败，
  由渲染层引导用户到 Windows「设置 → 隐私和安全性 → 麦克风」开启权限。

## [1.5.3] — 2026-12-03

### 新增（Added）

- **未签名预览版更新降级**：自动识别 macOS ad-hoc / 未签名构建与 Windows 未签名安装包。
  未签名 macOS 构建不再尝试应用内下载安装，也不在退出时自动安装，改为检查版本后打开发布页手动下载；
  更新卡片显示「未签名预览版」标识与更新说明。
- **新增「安装与帮助」设置页**：内置 macOS Gatekeeper 与 Windows SmartScreen 处理步骤、
  一键复制的解除隔离命令、更新方式说明、凭证失效恢复步骤，以及 GitHub Issues / 使用文档入口。
- **凭证失效可恢复**：模型服务读取时标记 `keyInvalid`，在模型服务页和全局横幅提示重新填写；
  MCP 与邮箱凭证解密失败时标记为失效；重新填写后立即恢复，不影响会话与文件。

### 修复（Fixed）

- **修复未签名构建启动/发送报错不明确**：模型 Key 无法解密时，启动不再中断，发送任务前给出
  「请到设置 → 模型服务重新填写 API Key」的明确指引，而不是抛出底层解密错误。
- **修复更新卡片信息缺失**：展示新版本更新说明与手动下载入口，避免用户误以为更新功能损坏。

## [1.5.2] — 2026-12-02

### 改进（Changed）

- **Windows 与 macOS 功能对齐**：Windows 应用菜单改为完整中文菜单（文件 / 编辑 / 视图 / 窗口 / 帮助），
  与 macOS 的菜单名称和加速键保持一致；窗口与任务栏补齐应用图标。
- **Windows 命令执行更可靠**：PowerShell 脚本统一写入 UTF-8 BOM，Windows PowerShell 5.1 下
  中文命令与中文路径不再乱码；子进程补齐 `SystemRoot` / `ComSpec` / `PATHEXT` 等系统变量，
  并把 `USERPROFILE` / `APPDATA` 隔离到任务临时目录，`git`、`npm`、`python` 与 PowerShell 均能正常启动。
- **Windows Python 启动器修复**：`py` 启动器参数顺序改为 `py -3 -B …`，只命中 `py.exe` 的机器也能执行
  `python_run`；`python_run` 的工具说明按平台给出 Windows 安装指引。
- **补充 Windows 用户级 Git 路径**：自动识别 `%LOCALAPPDATA%\Programs\Git`，Git for Windows 默认安装位置无需手动配置 PATH。

### 修复（Fixed）

- **修复 Windows 敏感文件检查绕过**：命令中的反斜杠路径（如 `C:\Users\me\.ssh\id_rsa`）此前无法命中
  敏感路径规则，现统一分隔符后拦截私钥、`.env`、云厂商凭证等资源。
- **修复 `format` 误拦截**：`git log --format=…`、`npm run format` 不再被当成磁盘格式化命令，
  仅拦截 `Format-Volume`、`diskpart` 与 `format C:` 等真实格式化操作。
- **修复 Windows 绿色版更新提示**：Portable 版不再尝试下载 NSIS 安装包导致安装失败，改为提示从
  Release 下载新版覆盖；自动更新清单只保留 Setup 安装包，避免更新器误选绿色版。
- **修复打包版窗口图标缺失**：Windows/Linux 窗口显式使用随包 `icon.png`，任务栏与窗口标题栏图标一致。

## [1.5.1] — 2026-12-02

### 变更（Changed）

- **精简执行模式文案**：输入框上方的模式选择只保留「快速 / 均衡 / 极致」三个名称，
  移除上下文条数、等待时长与检索复核策略等技术性说明；档位差异改为悬浮提示中的一句话描述，
  避免把内部实现参数暴露给普通用户。
- **重新设计模型配置弹窗**：按「服务信息 / 身份验证 / 可用模型 / 生成参数」分为四个区块，
  补齐字段说明、模型数量、服务类型与 temperature 滑杆，操作栏固定在底部，长表单滚动时仍可随时保存。

### 修复（Fixed）

- **修复模型配置弹窗内容贴边**：设置弹窗的 `padding:0` 规则误命中了嵌套的编辑弹窗，
  导致字段与弹窗边缘没有留白；现在只作用于设置弹窗自身的内容区，嵌套弹窗恢复正常内边距。
- **修复打包版冒烟自检偶发误报**：`--smoke-test` 在 bootstrap 返回后立即检查 `app-shell`，
  与 React 首次渲染存在时序竞争；改为轮询等待，发布校验不再出现假失败。

## [1.5.0] — 2026-12-01

### 新增（Added）

- **任务标题重命名**：会话头部支持双击标题或点击铅笔按钮就地改名，Enter 保存、Esc 取消，
  长标题自动截断并保留完整悬浮提示，不再只能沿用首条消息自动生成的标题。
- **对话导出为 Markdown**：新增 `session:export` IPC 与主进程渲染器，按时间顺序导出提问、
  回答、附件名与结果文件，剔除思考过程、执行日志和密钥，保存路径由系统保存对话框确认。
  导出入口位于会话头部，任务执行中自动禁用，避免导出未完成的半成品。
- **任务搜索覆盖对话正文**：左侧任务搜索从「仅标题」扩展为「标题 + 消息内容」，
  命中正文时显示两行上下文片段，并提供一键清除搜索按钮。
- **应用内统一确认弹窗**：删除任务、技能、工作流、定时任务、应用连接以及开启完全访问时，
  改用带危险色强调、可键盘操作的确认框，替代会阻塞渲染进程的 `window.confirm`。
- **快捷键与帮助**：新增 `⌘/Ctrl + 1–8` 页面跳转，导航项悬浮提示显示快捷键；
  设置页新增快捷键速查表（新建、聚焦输入框、设置、切换页面、发送、换行、关闭弹窗）。

### 改进（Changed）

- **弹窗可达性**：所有弹窗支持 Esc 关闭、Tab 焦点循环、打开时自动聚焦、关闭后焦点归还，
  并在打开期间锁定背景滚动；嵌套确认框只由最顶层响应 Esc，不会误关下层弹窗。
- **异常恢复**：新增渲染层错误边界，界面异常时展示可操作的恢复页（重新加载 / 复制诊断信息），
  不再白屏；首启 bootstrap 失败时展示错误原因与「重新加载」按钮，而非无限加载。
- 定时任务「立即执行」增加执行中状态与防重复点击；通知 Toast 增加 `role`/`aria-live`，
  错误信息可被读屏软件及时播报。
- 侧边栏「偏好设置」齿轮改为打开基础设置（模型服务仍由模型状态卡进入），符合入口语义。

### 修复（Fixed）

- **修复工作区文件页在 Windows 下的上级目录与路径拼接**：路径工具改为同时识别 `/` 与 `\`，
  正确返回 `C:\Users\...` 的父目录与盘符根目录，新建文件使用与当前目录一致的分隔符；
  目录下拉不再按 `/` 截断 Windows 路径。

## [1.4.0] — 2026

### 新增（Added）

- **场景模板库**：空会话欢迎页由 3 张硬编码卡片扩展为 12 个可直接点击的办公场景
  （周报、PPT、会议纪要、表格分析、合同审阅、项目方案、竞品分析、长文摘要、翻译、
  文件整理、表格清洗、研究简报），模板数据收敛到 `src/shared/templates.ts` 并带完整
  单测；每个模板自带适配的执行模式与预期产出徽标（Word / PPT / Excel / 文字回答），
  团队协作模式下只显示团队模板。
- 模板点击后通过 `composer-suggestion` 事件同时回填提示词与执行模式，`{{workspace}}`
  占位符自动替换为当前工作区，未提供时移除占位符，避免把模板变量发给模型。
- 三档执行模式新增可解释摘要：输入框模式按钮显示「最快出结果 / 默认推荐 / 最慢最细」
  标签，悬浮提示展示上下文轮数、超时与复核策略的具体差异。
- 新增 `scripts/record-demo-gif.sh`：基于 ffmpeg 的屏幕录制与调色板两遍压缩流水线，
  一键产出可直接放入 README 的 960px / 15fps 演示 GIF。

### 变更（Changed）

- **执行模式重构（行为变化）**：
  - 「均衡」模式现在显式下发 `reasoning_effort: medium`。此前该参数被刻意省略，
    实际思考强度由各厂商默认值决定，部分厂商默认 high，导致均衡比极致更慢且不可预期。
  - 工具步数上限不再按模式缩放，用户在设置中的 `maxSteps` 即硬上限，三档一致；
    原 `stepLimit(configured)` 恒等函数移除。
  - 历史上下文从「按消息条数截断」改为「条数 + token 预算双约束」
    （快速 8 条 / 8k token，均衡 24 条 / 24k，极致 40 条 / 60k），新增
    `src/main/agent/history.ts`，CJK 按 1 字 1 token、ASCII 按 4 字符 1 token 估算，
    单条超预算的当轮消息仍保留。
  - 只读工具并行宽度按模式区分（6 / 8 / 10），检索完整性复核阈值按模式区分
    （快速不复核、均衡 2 次检索后复核、极致 1 次即复核）。

### 清理（Removed）

- 删除开源重构遗留的 `resources/release-notes-mac.md`：内容仍是旧商业版
  （登录滑动续期、SkillHub、会议纪要等已移除功能）的更新说明，且无任何构建配置引用。

## [1.3.2] — 2026

### 修复（Fixed）

- 修复模型配置弹窗在矮窗口下内容超出却无法感知滚动的问题：首启引导弹窗补齐 flex
  高度约束与独立滚动，配置弹窗与引导弹窗统一加粗滚动条（9px、紫色 thumb、hover
  加深、Firefox `scrollbar-width:thin` 适配），`overscroll-behavior:contain` 防止滚动穿透。
- 模型配置页边距美化：修复模板卡片/已配置列表贴边、与弹窗边框无间隔的问题，补齐
  modal-body 与设置卡片内边距、模板网格与列表间距，并在矮屏断点压缩留白优先保证内容高度。

## [1.3.1] — 2026

### 修复（Fixed）

- **修复 Windows 导出 PDF 标题/表头中文乱码与文本不可提取**：根因是 pdfkit/fontkit
  不支持 `.ttc` 字体集合（注册直接抛 `Not a supported font format`），而 Windows 系统
  中文字体（msyh/simhei/simsun）与 mac 系统字体全部是 ttc，粗体静默回退 Helvetica 后
  中文无字形、ToUnicode 映射损坏。修复：① 随包补齐 Noto Sans SC **Bold** 字面
  （OFL-1.1，OTF/CFF，8.5MB），常规 + 粗体均走随包字体；② 字体解析层过滤全部
  `.ttc` 系统候选，避免注册必抛错的集合文件；③ 修正平台工具测试在非 darwin runner
  上的默认值断言。该问题自 1.2.0 起导致 Windows CI 单测红灯、Windows 发布工作流无法通过。

### 新增（Added）

- 技能中心新增「外部开源技能」跳转入口（详见下方 Unreleased 条目，随本版首次发布）。

### 技能中心：外部开源技能跳转入口

- 新增「外部开源技能」区（仅在 技能中心 → 自定义 标签展示），收录经合规核实的官方目录：
  Anthropic 官方技能仓库（github.com/anthropics/skills）、Agent Skills 开放标准站
  （agentskills.io）及其标准仓库（github.com/agentskills/agentskills，Apache-2.0）。
- 合规边界：应用仅提供 https 跳转入口（系统浏览器打开，主进程白名单校验），不托管、
  不镜像、不分发任何第三方技能；每张卡片标注维护方与许可证（Apache-2.0 / source-available
  以源仓库 LICENSE 为准），底部附版权与安全声明，提示用户仅从官方渠道获取并自行核对许可证。
- 下载引导：同区提供「导入文件 / 导入文件夹」按钮，用户从外部下载 SKILL.md 或技能文件夹后
  可直接走既有本地导入流程，技能完全在本机解析，不上传服务器（不恢复已移除的云市场）。
- 新增 `tests/external-skill-sources.test.ts`（4 例）：校验来源 id 唯一、https 白名单域、
  版权方/许可证字段完整与 Anthropic source-available 的如实标注。

## [1.3.0] — 2026

### Windows 平台功能对齐 macOS（同源客户端）

#### 新增（Added）

- 渲染层平台工具 `src/shared/platform.ts`：bootstrap 下发 `platform` 与 `hasCommandSandbox`，
  统一提供平台判断、修饰键（⌘/Ctrl）、密钥箱名称（钥匙串/DPAPI/密钥环）、文件管理器名称等，
  文案与快捷键不再硬编码 macOS。
- Windows Python 全链路解析：平台适配器新增 `findSystemPython()`，递归探测
  `%LOCALAPPDATA%\Programs\Python\Python3xx`、`Program Files\Python3xx` 标准安装位，
  支持 `py.exe` 启动器（自动补 `-3`）与受信 PATH 回退（WindowsApps/Scoop/Chocolatey），
  修复「勾选 Add to PATH 仍找不到 Python」的死链路。
- Windows 超长 PowerShell 命令分块：`shell_exec` 超过 256KB 自动写入临时 `.ps1` 并以
  `-File` 执行，对齐 mac 的 8MB 上限与 64KB 分块机制，规避 CreateProcess 32K 命令行限制。
- Windows 模型工具契约平台化：`platformLocalTools()` 在 win32 下把 `shell_exec` 的描述与
  shell 枚举切换为 PowerShell，模型不再按 POSIX 语法生成必然失败的脚本。
- Windows HEIC/HEIF/WEBP 图片转码兜底：jimp 不支持的格式经系统 WIC
  （`System.Windows.Media.Imaging`）离线解码为 PNG 再统一缩放，iPhone 照片与网页截图
  在 Windows 上的视觉识别链路打通。
- Windows 遗留 `.doc/.docm/.dot/.dotx` 文档：安装 Word 时经 `Word.Application` COM
  自动提取文本（对齐 mac textutil），未安装时保留「另存 docx」指引。
- Windows 应用身份与菜单：启动时 `app.setAppUserModelId('com.aimate.app')` 修复通知归组；
  非 mac 平台补齐 文件/编辑/视图/窗口/帮助 菜单，注册 Ctrl+N 等加速器与「关于」入口。
- MCP stdio 服务注入平台受信 PATH，Windows GUI 进程下默认 `npx` 类服务不再因 PATH 缺失连接失败。

#### 变更（Changed）

- 快捷键从 `metaKey` 单平台改为平台主修饰键（mac: ⌘，Windows/Linux: Ctrl），侧边栏
  快捷键提示与 tooltip 同步显示 `⌘ N` / `Ctrl N`。
- 全量清理渲染层硬编码 macOS 文案：「macOS 钥匙串」改为按平台显示 DPAPI/密钥环，
  「你的全能 AI 办公伙伴 · macOS」「在 Finder 中显示」「使用 macOS 默认应用打开」
  全部平台化；safe-vault 解密失败提示不再对 Windows 用户提「钥匙串」。
- 安全设置页按 `hasCommandSandbox` 如实说明：macOS 显示 Seatbelt 沙箱约束，
  Windows/Linux 显示「无内核级沙箱，由白名单 + 高风险拦截 + 工作区写入边界约束」，
  删除对 Windows 用户的虚假沙箱承诺；同步修正平台层文档中不存在的「Job Object」描述。
- Windows OCR 脚本从 `GetFileFromApplicationUriAsync(file:// URI)` 改为
  `GetFileFromPathAsync`，兼容普通盘符与 UNC 路径；OCR 引擎缺失时给出语言包安装与
  视觉模型兜底指引。
- `verify-release --require-blockmaps` 新增 NSIS `.exe.blockmap` 校验，Windows 发布前
  完整性门禁与 mac 对齐；Windows CI 门禁补齐 `npm run build`（此前只跑 lint/typecheck/test）。

#### 测试（Tests）

- 新增 `platform-renderer.test.ts`（4 例）与 Windows 平台守卫用例（PowerShell 工具契约、
  `.ps1` 分块、WIC/Word COM 脚本生成、OCR 路径 API、共 8 例），Windows CI 从 0 真机覆盖
  提升为按平台守卫执行；全量 502 例（500 通过 + 2 个非 Windows 平台守卫跳过）。

## [1.2.0] — 2026

社区版交付质量版本：文档导出引擎、PPT 引擎重构与本地性能/安全加固（不涉及登录与鉴权逻辑变更）。

### 新增（Added）

- 文档导出支持配图输入（PDF / PPTX）：每篇最多 8 张 PNG/JPEG、单张 20MB 上限，
  路径走工作区授权边界解析，data URL 与工作区内路径二选一。
- `AppLogger` 本地日志服务：落盘前统一脱敏并 AES-256-GCM 逐行加密
  （`AIMATE1|iv|tag|ct`，密钥文件 0600、单文件 2MB 轮转），并提供解密读取接口。
- 全局异常捕获：`uncaughtExceptionMonitor` + `unhandledRejection` 只记录、不接管
  Electron 默认崩溃行为。
- IPC 全通道来源守卫：主进程包装 `ipcMain.handle/on`，拒绝非主框架、about/data/
  devtools/远程来源事件；sandbox preload 内联 5 个推送通道白名单与订阅校验。
- ModelClient LRU 连接池（上限 8，按配置摘要 + API Key 哈希复用实例与用量回调）。

### 变更（Changed）

- **Word / PDF 中文导出修复（macOS + Windows 同源）**
  - 重写跨平台字体栈：随包字体 → 平台系统字体（macOS / Windows / Linux 候选表）→ 引擎兜底，
    修复 Windows 上中文退化为 Helvetica 方框的问题；Word 统一四段式 rFonts（Calibri 拉丁 +
    标题宋体 / 标题黑体 / 正文仿宋 / 引用楷体）。
  - 行距全部改为 AUTO 比例行距（替代旧 EXACT 固定磅值），放大字号不再裁切字形。
  - 正文 Markdown 原生渲染：标题（H1–H6）、无序/有序列表、引用、代码块、分隔线、GFM 真表格
    与行内加粗/斜体/代码/链接，不再以原始标记文本落盘。
  - PDF 重写为 token 化排版：真表格（固定等宽列、表头跨页重复、斑马纹、超长单元格省略号截断
    +「截断提示」）、PNG/JPEG 配图页、标题页眉与「第 X 页 / 共 Y 页」页脚、自适应行距。
- **PPT 引擎重构**：字号/配色/布局全部收敛到 `PPT_THEME` 设计令牌；删除无数据源的假柱状图
  （无真实数值列时改画关键句卡片，仅在有数值列时生成原生 chart）；新增章节分隔页、数据表格页
  （固定列宽 + 截断提示）、配图页与统一封面/结束页。
- ProviderStore 明文 Key 缓存带 vault 代数，任一写操作（持久化/删除/加密写入/初始化）
  即推进代数使缓存失效。
- 本地日志脱敏覆盖：Bearer / sk- / ak- / rk- / ghp_ / AKIA / JWT / 邮箱 / 卡号 /
  JSON 凭证键 / webhook access_token / `safe:` 密文。

### 修复（Fixed）

- 修复 Markdown 引用块解析在连续 `>` 行下不前进索引导致的死循环。
- 修复 Windows 盘符路径（`C:\…`）在非 win32 平台被误判为工作区相对路径、绕过边界检查的问题。
- 修复联网 npm 安装测试的环境依赖：改为离线本地包安装，测试不再依赖网络与公共 registry。

## [1.1.4] — 2026

纯发布工程修复版本，应用功能与 1.1.3 完全一致。

### 修复（Fixed）

- 修复私有仓库发布后校验环节误报 404 的问题：`verify-published.mjs` 原先直接以原始 URL
  下载 `latest-mac.yml` / `latest.yml`，私有仓库的 Release 资产下载需要走 GitHub Assets API
  并携带令牌，导致清单校验在发布实际成功后仍因 404 失败。现改为通过 assets API 解析下载地址，
  私有 / 公共仓库均能正确校验已发布清单，不再误判发布失败。

## [1.1.3] — 2026

macOS 与 Windows 同源客户端（同一套 `ai-mate-desktop` 源码构建）的权限、文件页与凭证识别修复版本。

### 修复（Fixed）

- **工作区外操作不再逐项弹窗打断**：对授权工作区之外的普通文件读取、写入、覆盖、删除以及
  越界命令，改为自动放行并把决策写入本地审计（`audit.jsonl`，区分 `outside-read` /
  `outside-write` / `outside-command-read` / `outside-command-write` 等类型），不再弹出
  授权对话框。安全底线保持不变并在权限层前置硬拦截，完全访问模式也不能绕过：
  - 私钥、`.env`、云凭证、证书等敏感资源一律硬拒绝；
  - `sudo` / `rm -rf` / 提权、磁盘格式化、关机、内网扫描等高危命令一律硬拦截（不弹窗、不放行）；
  - 仅 MCP 变更类工具与 `web_fetch` 显式抓取内网/回环地址仍弹窗一次，并在会话内记忆选择。
- 修复 Windows 同源客户端仍沿用「工作区外一律弹窗」旧策略、且缺少敏感资源硬拒绝与统一审计的
  问题，两端权限判定、审计字段与测试用例对齐。
- 修复 `rm -f <含 r/f 字符的路径>` 被高危命令正则误判为 `rm -rf` 的缺陷：原正则用 `.*`
  前瞻扫描整条命令，会把路径里同时出现 `r`、`f` 的普通单参删除误拦，现仅在参数标志位内匹配。
- **文件页底部文件看不到、无法滚动**：`.file-layout` 原先写死 `height: calc(100vh - 190px)`
  且 `overflow: hidden`，未计入页头实际高度导致底部被裁切。改为 flex 自适应剩余高度
  （`.files-page` 纵向铺满、`.file-layout` 用 `flex:1; min-height:0`），文件列表在面板内部
  独立滚动，表头与底部「N 个项目」计数栏始终可见。
- **凭证识别正则缺陷**：
  - 修复小写 `token:`、`CLIENT_SECRET=xxx`、`client_secret:` 等键名无法识别的问题；
  - 修复无左边界 + 非捕获组替换导致 `CLIENT_SECRET=xxx` 被截断成
    `CLIENT_$1=[REDACTED]`、并把复合键里的 `SECRET` 误判成独立 `API_KEY` 的问题，
    现以负向后顾锚定完整键名并保留键名输出（如 `CLIENT_SECRET=[REDACTED]`）；
  - `isCredentialAuthError` 移除裸 `token` 关键字判定，`max_tokens`、token 用量/限流等
    无关错误不再把正常凭证误标为失效；`markAuthError` 内部再加一道精准命中兜底，仅真正的
    鉴权失败（401/403、invalid/expired token、EAUTH 等）才标记凭证过期。

## [1.1.2] — 2026

面向 macOS 用户的安装体验修复版本，应用功能与 1.1.1 一致。

### 修复（Fixed）

- 修复 macOS 浏览器下载后打开提示「AI Mate 已损坏，无法打开，应该移到废纸篓」的问题：
  根因是 ad-hoc 签名应用携带下载隔离标记（`com.apple.quarantine`）时被 Gatekeeper 拦截，
  并非安装包真的损坏。
- DMG 内置「打不开？双击我（Gatekeeper 解封）.command」：双击即可自动扫描并解封所有
  已安装副本（含浏览器重复下载产生的「AI Mate 2.app」），同时重做本地签名并校验。
- README 下载章节与 FAQ 补充三种解封方式（系统设置「仍要打开」、终端 `xattr -dr` 命令、
  DMG 内置工具），明确该提示是未公证应用的预期行为。

## [1.1.1] — 2026

纯发布工程修复版本，应用功能与 1.1.0 完全一致。

### 修复（Fixed）

- 修复应用内自动更新清单被单架构覆盖的问题：工作流按架构串行构建时，后一次
  electron-builder 生成的单架构 `latest-mac.yml` / `latest.yml` 会覆盖前一次，
  导致 1.1.0 的 Release 上 macOS 清单只剩 x64、Windows 清单只剩 arm64，另一架构用户
  （含主流的 Apple Silicon 与 Windows x64）无法通过应用内更新发现新版本。
- 新增 `publish-merged-manifest.mjs`：双架构构建完成后按本地产物合并清单（重算
  SHA-512 / size、校验双架构覆盖），经 Release Assets API 删旧传新；发布后校验
  脚本增加「清单必须同时包含 arm64 与 x64 条目」断言，残缺清单直接判失败。

## [1.1.0] — 2026

### 新增（Added）

- **七家主流模型提供商直连模板**：macOS 与 Windows 客户端（同一套 `ai-mate-desktop` 源码）统一新增
  腾讯云（混元 TokenHub）、Kimi（月之暗面）、智谱 AI（BigModel / GLM）、MiniMax、百度智能云（千帆）、
  华为云（MaaS 盘古）、小米 MiMo 七套预置 Provider 模板；Base URL、鉴权方式与默认模型名均按各厂商
  官方 OpenAI 兼容文档逐条核对（2026-11）。用户只需选择模板、粘贴自己的 API Key 即可开始对话，
  无需手工填写服务地址；连通性测试、模型清单拉取、健康探测与多模型切换对新厂商同样生效。
- 模板预置模型跟随各平台当前在售版本：腾讯云 `hy4` / `hy4-flash` / `hy3`，Kimi `kimi-k3.1-pro` /
  `kimi-k3`，智谱 `glm-5.3` / `glm-5.2` / `glm-4.6`，MiniMax `MiniMax-M3.1-Flash` / `MiniMax-M3`，
  千帆 `ernie-5.1` / `ernie-5.5-flash-preview` / `deepseek-v4.1-flash`，华为云 `openpangu-2.1-pro` 等，
  小米 `mimo-v2.6-pro` / `mimo-v2.6-flash`。
- Provider 模板卡的图标、语义配色与设置页 / 侧栏 / 首启引导文案同步补齐；新增
  `tests/provider-templates.test.ts`，覆盖「每个 kind 有且只有一个模板、云端强制 https 与 API Key、
  官方地址与默认模型名断言、模板内模型 id 不重复」。

## [1.0.2] — 2026

1.0.1 的发布工程修复版本，不改变应用功能。

### 修复（Fixed）

- 修复私有仓库下发布状态回写因二次 clone 缺少认证而失败的问题，状态推送统一携带
  `GITHUB_TOKEN` 并改用独立 `release-status` 分支。
- 发布校验按平台分别核对各自必需资产，新增构建前心跳信号，便于在无 Actions API 访问时定位进度。

## [1.0.1] — 2026

首个正式版 1.0.0 的打磨升级，聚焦品牌统一、跨平台稳定性与发布可靠性。

### 变更（Changed）

- **品牌统一为 AI Mate**：npm 包名 `workbuddy-max` → `ai-mate`，应用标识 `com.workbuddy.max`
  → `com.aimate.app`，用户数据目录、工作区隐藏目录（`.workbuddy` → `.aimate`）、内置技能
  环境变量、显示名与文档中的旧品牌名全部清理，零旧名称残留。
- **GitHub 发布流水线加固**：构建前用 `ensure-release` 保证 Release 为正式（非草稿）状态，
  避免资产上传到草稿后对外不可见；mac 与 Windows 发布改为单 job 内分架构顺序构建并共用
  并发组，杜绝多任务并发覆盖同一 Release 导致资产丢失；发布后自动校验关键资产并回写状态。

### 修复（Fixed）

- 修复 Windows 盘符路径（`C:\...`）在权限判定中无法识别、8.3 短名（`RUNNER~1`）与
  大小写差异导致的工作区外路径授权失败。
- 修复硬编码 macOS 字体路径导致的 Windows/Linux 中文 PDF 乱码，随包分发 OFL 许可的
  Noto Sans SC TrueType 字体并按运行环境解析。
- 内嵌 Python 与联网安装类单测改为按环境可用性跳过，CI 全新检出不再因缺少本地运行时而失败。

## [1.0.0] — 2026

首个正式开源版本。直连优先（direct-first）的双平台本地 AI 工作台，macOS 与 Windows 同源构建。

### 新增（Added）

- **跨平台 / 响应式屏幕适配**：窗口初始尺寸按屏幕可用区自适应，最小尺寸下调至 880×600；
  新增 `responsive.css`，覆盖 1280 / 1100 / 900 / 640 四档宽度与矮屏，窄屏自动折叠侧栏为
  图标态、三栏退化为单主栏、设置页改纵向布局；Windows / Linux 自动回退系统标题栏并微调滚动条。
- **应用内自动更新**：重新引入 `electron-updater`（MIT），在「偏好设置 → 关于产品 → 软件更新」
  可检查、下载并重启安装 GitHub Releases 上的新版本；启动后静默探测、不强制弹窗、不自动下载。
- **GitHub Releases 发布流水线**：新增 `release-client.yml`，打 `v*` tag 即在 macOS 上
  分别构建 arm64 / x64 的 dmg + zip，自动创建 Release 并上传 `latest-mac.yml`。
- Mac 双架构支持：同时产出 Apple Silicon（arm64）与 Intel（x64）安装包。

### Windows 平台移植（完整能力对齐）

- **平台抽象层**：新增 `src/main/platform/`（统一接口 + mac/windows/linux 适配器），把命令沙箱、
  本机 OCR、图像转码、遗留文档转换等操作系统差异收敛到一处，业务代码按 `process.platform` 分发。
- **命令执行**：Windows 以参数数组 + `shell:false` 启动（杜绝命令注入），`shell_exec` 走
  PowerShell、`run_command` 支持 python/powershell；Seatbelt 无免驱动等价物，改用命令白名单 +
  高风险拦截 + 超时 + 输出上限 + 工作区写入边界的应用层约束；Node 运行时启动器生成跨平台 `.cmd`。
- **本机 OCR**：Windows 调用系统内置 `Windows.Media.Ocr`（WinRT，离线、免安装、支持中英文），
  PDF 经 `Windows.Data.Pdf` 渲染后逐页识别，输出与 mac Vision 相同的 JSON 形状。
- **图像与文档**：用纯 JS 的 jimp（MIT）替代 sips 做 JPEG 转码；RTF/ODT 用纯 JS 解析替代 textutil，
  老式 .doc 明确提示另存 .docx。
- **打包与 CI**：新增 `win`（NSIS 安装包 + portable，x64/arm64）配置、`.ico` 图标与 `make:ico` 脚本、
  `release-client-windows.yml` 发布工作流，client-ci 增加 `windows-latest` 质量门禁；
  `verify-release` 同时支持 `latest-mac.yml` 与 `latest.yml`。
- **安全增强**：高风险命令检测覆盖 PowerShell（执行策略绕过、IEX 下载执行、格式化、服务/计划任务/
  注册表自启动、强制递归删除等），临时目录豁免识别 Windows 的 TEMP/TMP。
- **本地交叉构建验证**：在 macOS 上经 electron-builder 实际产出 Windows PE32 安装包与 portable
  （NSIS `.exe`）及 `latest.yml`，并确认包内已含平台适配器与 jimp、未混入 mac 专属 vision-ocr。
- macOS 行为保持逐字节不变，重构后 307 个测试全部通过。

### 变更（Changed）

- **嵌入式 Python 改为可选**：开源包不再内嵌 284MB Python 运行时，安装包体积由约 284MB
  降至约 199MB；`python_run` / `shell_exec` / `run_command` 在缺少内嵌运行时时自动回退系统
  `python3`，均不可用时给出明确安装指引，其余功能不受影响。
- `electron-builder` 移除对未入库 `resources/python` 的 `extraResources` 强制引用，
  全新克隆与 CI 环境可直接构建。
- 修复 preload 在 `<html>` 元素创建前访问 `document.documentElement` 导致的渲染层白屏问题。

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
