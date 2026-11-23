# AI Mate 1.0.2 推广内容包

> 用法：每个平台一篇成品，登录后直接复制粘贴。标题给了多个备选，标签按需取用。
> 所有功能描述均与产品实际能力一致，未夸大；发布前可按个人语气微调。

---

## 一、知乎（深度长文，建立专业信任）

### 标题备选
1. 我把大模型客户端做成了纯本地、免登录的开源软件，数据不出本机
2. 不想把 Key 和对话记录交给第三方？我开源了一个本地优先的 AI 工作台
3. 一个 Electron 项目如何同时跑通 macOS 和 Windows：AI Mate 开源复盘

### 正文

作为一个每天都要和大模型打交道的开发者，我一直有个别扭的地方：市面上大多数 AI 客户端，要么强制登录、把数据存到厂商服务器，要么把"对话""Agent""办公自动化"拆成好几个订阅产品。

于是我花了几个月，做了一个自己愿意天天用的东西，并把它完整开源了——**AI Mate**。

#### 它解决的核心问题：数据主权

一句话概括：**无需登录、无需后台、数据全程不出本机**。

- 模型 Key 存在系统原生密钥箱里（macOS Keychain / Windows DPAPI 加密），不是明文配置文件
- 对话、工作区、本地知识库都落在你自己的硬盘
- 断网也能用本地 Ollama，网络受限时自动降级而不是直接报错

#### 直连你已有的模型，不赚差价

它不绑定任何厂商，也不替你转发请求。你可以直接填自己的：

- 阿里云百炼、火山方舟、DeepSeek
- 本地 Ollama
- 任意 OpenAI 兼容端点（自建网关、第三方中转都行）

Key 是你和模型厂商之间的事，客户端只负责把请求发出去。

#### 不只是聊天框

把几类高频工作收敛到一个 App：

- **AI Agent / 工作流自动化**：多步任务、命令执行带白名单和高危拦截
- **办公文档生产**：Word / PPT / PDF / 表格，含 OCR 和文档解析
- **本地知识库（RAG）**：纯本地检索，不依赖外部向量服务
- **应用内自动更新**：基于 electron-updater，一键下载重启安装

#### 跨平台是认真做的，不是套个壳

macOS 和 Windows **同源一套代码**，通过平台抽象层把系统差异收敛到一处：

- Windows 用系统内置的 `Windows.Media.Ocr` 做离线中英文 OCR，不用额外装运行时
- 命令执行在 Windows 上走参数数组 + `shell:false`，从机制上杜绝命令注入
- 中文 PDF 字体随包分发 OFL 许可的 Noto Sans SC，避免 Windows 上乱码
- 命令沙箱、图像转码、遗留文档转换都做了对应平台适配

项目用 React 19 + Electron 45 + TypeScript，代码结构对想学习 Electron 跨平台的同学也有参考价值。

#### 完全开源，双许可

核心采用 Apache License 2.0，所有依赖都规避了 GPL/AGPL 这类强传染许可，商业使用也安心。

**macOS（Apple Silicon / Intel）和 Windows（x64 / ARM）的安装包都已在 GitHub Releases 提供，免费下载。**

如果你也在意"我的数据到底存在哪"，欢迎试一下，也欢迎提 Issue 和 PR。

#### 标签
`开源软件` `AI工具` `Electron` `数据安全` `效率工具` `本地部署`

---

## 二、掘金（开发者技术向，重实现细节）

### 标题备选
1. Electron 跨平台踩坑实录：一套代码搞定 macOS + Windows 的本地 AI 工作台
2. 开源一个本地优先的 AI 桌面客户端（React 19 + Electron 45）
3. Windows 兼容 macOS 沙箱、OCR、中文字体，我是这样做的

### 正文

## 背景

开源了一个本地优先（local-first）的 AI 桌面客户端 **AI Mate**，macOS 和 Windows 同源构建。这篇不堆功能，专门讲几个跨平台开发里真正花时间的坑。

技术栈：React 19 + Electron 45 + TypeScript + Vite，打包用 electron-builder。

## 1. 平台抽象层：把 `process.platform` 收敛到一处

业务代码里到处写 `if (process.platform === 'win32')` 很快会失控。我的做法是定义统一接口，按平台提供 adapter：

```
src/main/platform/
├── types.ts          # 统一接口定义
├── mac-adapter.ts    # Seatbelt 沙箱、Vision OCR、sips
├── windows-adapter.ts# WinRT OCR、PowerShell、jimp
└── linux-adapter.ts
```

业务层只依赖 `types.ts` 的接口，运行时按平台注入实现，测试里再用 mock 替换。

## 2. Windows 命令执行：默认就防注入

macOS 上有 Seatbelt 沙箱，Windows 没有免驱动等价物。我的策略是应用层约束：

- 子进程一律用**参数数组**启动、`shell: false`，命令字符串无法被 shell 解释，从根上杜绝注入
- `shell_exec` 走 PowerShell，`run_command` 支持 python/powershell
- 命令白名单 + 高危命令拦截（`rm -rf`、提权等）+ 超时 + 输出长度上限 + 工作区写入边界

## 3. 离线 OCR：用系统能力，不打包重型运行时

- macOS：Vision 框架
- Windows：`Windows.Media.Ocr`（WinRT），系统自带、离线、支持中英文，PDF 先用 `Windows.Data.Pdf` 渲染成图再逐页识别
- 两端输出统一的 JSON 结构，上层无感知

好处是安装包不用为 OCR 额外塞几百 MB 模型。

## 4. 中文 PDF 乱码：字体路径不能写死

最初硬编码了 macOS 的字体路径，Windows 直接乱码。修复方案：

- 随包分发 OFL 许可的 **Noto Sans SC TrueType**（注意 PDFKit 只认 TTF，OTF 不行）
- 字体解析函数按打包路径 / 开发路径 / 系统回退三级查找

## 5. 权限系统里的 Windows 路径坑

测试在 macOS 上全绿，Windows CI 却挂一片，根因有两个：

- **盘符路径**（`C:\...`）的正则识别：POSIX 的 `/` 开头规则完全不适用，需要专门匹配盘符 + 反斜杠/正斜杠
- **8.3 短名**（如 `RUNNER~1`）和大小写不敏感：`insideRoot` 比较统一转小写、用 `realpathSync` 展开短名

## 6. 发布流水线

electron-builder 单 job 内分架构顺序构建（避免并发上传同一 Release 互相覆盖），配合自建的 `ensure-release` 脚本保证 Release 是正式态而非草稿。应用内自动更新走 electron-updater，mac 用 zip、Windows 用 NSIS 安装包作为更新载体。

## 最后

项目 Apache-2.0 开源，双平台安装包在 GitHub Releases。代码里对 Electron 跨平台、本地 RAG、安全沙箱有兴趣的同学，欢迎看源码交流。

#### 标签
`Electron` `React` `TypeScript` `Windows` `开源` `桌面端` `跨平台`

---

## 三、小红书（种草短平快，重标题和情绪点）

### 标题备选（选一个）
1. 后悔没早发现❗数据完全在本地的免费 AI 软件
2. 打工人救命🆘一个 App 搞定聊天+做PPT+自动化
3. 不敢把资料喂给在线AI？这个开源工具真香

### 正文

姐妹们/兄弟们，找到一个让我安全感拉满的 AI 工具😭

**AI Mate**，开源免费，最戳我的点 👇

🔒 **数据全在自己电脑**
不用登录！不用联网传资料！Key 还加密存，对话和文件都留在本地，敏感文档终于敢丢给 AI 了

🤖 **自己的模型自己接**
百炼/火山/DeepSeek/本地 Ollama 都能连，不绑定厂商、不赚差价，有啥 Key 用啥 Key

📄 **不只是聊天**
写 Word、做 PPT、PDF 解析、OCR 识图、本地知识库……工作流还能自动化，一个顶好几个

💻 **Mac 和 Windows 都能用**
Apple 芯片/Intel/Windows 全架构都有安装包，界面还能自适应小屏

🆓 **完全免费开源**
Apache 协议，代码公开，没套路不收费

适合谁：
✅ 处理机密资料不敢用在线 AI 的
✅ 想省钱、用自己 Key 的
✅ 受够了一堆工具来回切的

GitHub 搜 **AI Mate** 就能下载，安装包都打包好了，小白也能装～

（第一次打开如果被系统拦，Mac 在「隐私与安全性」点仍要打开，Win 选「更多信息→仍要运行」，因为还没买签名证书，软件本身没问题✅）

#### 标签
\#AI工具 #效率工具 #开源软件 #免费软件 #电脑软件 #干货分享 #程序员 #办公神器

---

## 四、通用发布小贴士

- **知乎**：先发，长文权重高；回答相关问题（如"有哪些值得推荐的 AI 工具"）时附上文章链接
- **掘金**：技术文适合，发布后参与平台话题活动能拿到额外曝光
- **小红书**：首图决定点击率，建议做一张"功能图标 + 一句 slogan（数据不出本机）"的封面；评论区自己置顶一条下载方式
- **统一节奏**：三个平台错峰发（如隔 1-2 天），避免被判定搬运；标题不要一字不差地跨平台复制
- **合规红线**：不要写"破解""爬取""绕过"等词；未签名公证这点如实说明，避免用户误以为是病毒
- **引流落点**：所有平台统一引导到 GitHub 仓库，README 里已有完整下载表，形成单一可信入口
