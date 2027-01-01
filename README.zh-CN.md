<div align="center">

[English](README.md) | 简体中文

<img src="src-tauri/icons/128x128@2x.png" width="128" height="128" alt="Devot 应用图标">

# Devot

**适用于 Mac 和 iPhone 的本地优先 Markdown 笔记。笔记留在你的设备上，由你掌控。**

[![Latest release](https://img.shields.io/github/v/release/devot-notes/devot?label=release)](https://github.com/devot-notes/devot/releases)
[![GitHub stars](https://img.shields.io/github/stars/devot-notes/devot?style=flat)](https://github.com/devot-notes/devot/stargazers)
[![License: FSL-1.1-MIT](https://img.shields.io/badge/license-FSL--1.1--MIT-blue)](LICENSE)
[![Platform: macOS 15+, Apple Silicon and Intel](https://img.shields.io/badge/platform-macOS%2015%2B%20%C2%B7%20Apple%20Silicon%20%26%20Intel-lightgrey)](#下载)
[![devot.online](https://img.shields.io/badge/site-devot.online-black)](https://devot.online)
[![CI](https://github.com/devot-notes/devot/actions/workflows/ci.yml/badge.svg)](https://github.com/devot-notes/devot/actions/workflows/ci.yml)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-devot-notes-devot-4d025a1f/badge.svg)](https://www.tensorblock.co/mcp/servers/github-devot-notes-devot-4d025a1f)

[官网](https://devot.online) · [文档](https://devot.online/docs) · [下载](#下载) · [为什么选择 Devot](#为什么选择-devot) · [功能](#功能) · [AI 与 MCP](#claude-与其他-mcp-客户端) · [限制与边界](#限制与边界) · [参与贡献](#参与贡献)

</div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.webp">
    <img src="docs/images/hero.webp" alt="Devot 演示：打开一篇笔记，在编辑与预览分栏中输入一项任务，把状态设为已完成，再用搜索筛选笔记。">
  </picture>
</p>

适用于 Mac 和 iPhone 的本地优先 Markdown 笔记：实时预览、端到端加密同步、插件、主题，以及面向 AI 工具的 MCP。

Devot 把笔记保存在 Mac、iPhone 或 iPad 本机的 SQLite 数据库中。
写作、整理和搜索都可以离线完成，无需 Devot 账号。
是否同步笔记、发布加密网页、镜像到 Markdown 文件夹，或允许某个 AI 工具访问指定笔记本，全部由你决定。
产品官网是 [devot.online](https://devot.online)，使用指南见 [devot.online/docs](https://devot.online/docs)。

## 为什么选择 Devot

- **数据在本地，无需账号：** 笔记存放在本地 SQLite 数据库中，每天自动备份，支持完全离线搜索，包括设备端语义匹配和图片文字识别（OCR）。
- **由你掌控的端到端加密同步：** 通过你自己的 iCloud，或自行部署的 Cloudflare Workers / Node 中继（[docs/sync-relay.md](docs/sync-relay.md)），在 Mac、iPhone 和 iPad 之间同步。每篇笔记在离开设备之前就已加密。
- **为 AI 智能体和开发者工作流而生：** Claude Code、Codex、Claude Desktop、Antigravity CLI（`agy`）或任何 stdio MCP 客户端都可以直接连接 Devot 内置的 Mac 桥接程序，且只能访问你开启了 **允许 AI 访问**（Allow AI Access）的笔记本。还可以保留一个双向同步的 Markdown 镜像文件夹，供 Git、`grep` 和外部编辑器使用，或用 `devot` 命令行工具编写脚本。
- **在 Apple 设备上流畅原生：** 一个适用于 macOS 15 及以上版本（Apple Silicon 或 Intel）的通用签名应用，另有 iPhone 和 iPad 应用（iOS 26 及以上），目前在 TestFlight 公开测试。
- **源码公开，一次买断：** 所有功能可免费试用 30 天；一次性购买许可证即可在最多三台设备上永久解锁（[价格](https://devot.online/#pricing)）；也可以依据 [FSL-1.1-MIT](LICENSE) 免费 fork 并从源码构建（每个版本发布两年后转为 MIT）。

## 下载

**Mac（已签名并经过公证）：** 从[最新发布](https://github.com/devot-notes/devot/releases/latest)下载 `Devot_<version>_universal.dmg`，打开后把 Devot 拖到“应用程序”文件夹。
当前版本使用 Devot 的 Developer ID 签名并经 Apple 公证，需要 macOS 15 或更高版本（Apple Silicon 或 Intel）。
Devot 会自动检查更新；也可以选择 **Devot > 检查更新…** 立即检查。

**iPhone 和 iPad：** 加入 [TestFlight 公开测试](https://testflight.apple.com/join/3QkA8dZh)（需要 iOS 26 或更高版本）；App Store 版本尚未上架。
iPad 使用与 iPhone 相同的界面，窗口足够宽时以分栏显示。

**从源码构建（Mac）：** 需要 macOS 15 或更高版本（Apple Silicon 或 Intel）、Xcode Command Line Tools（`xcode-select --install`；打包分层应用图标需要完整的 Xcode 26 或更高版本）、Node 24+、pnpm 12，以及通过 `rustup` 安装的 Rust（详见 [`docs/development.md`](docs/development.md)）：

```sh
git clone https://github.com/devot-notes/devot.git
cd devot
pnpm install
pnpm dev      # 以热重载方式运行（使用独立的开发数据文件夹）
pnpm build    # 构建 src-tauri/target/release/bundle/macos/Devot.app
```

自己构建的版本不检查许可证，在本地解锁所有功能，并且不会碰到已安装正式版应用的数据库。
如何把本地构建的应用放进“应用程序”文件夹长期使用，见 [`docs/releasing.md`](docs/releasing.md)。

## 性能

以下是 Apple M1 Pro（16 GB，macOS 27.3，WebKit 27.2）上测得的中位数，完整方法、原始 JSON 结果、`pnpm bench` 与 `pnpm bench:large` 测试工具见 [`docs/benchmarks/README.md`](docs/benchmarks/README.md) 和 [`docs/benchmarks/large-notes.md`](docs/benchmarks/large-notes.md)。
渲染层测试在负载均值 7.8 下测得（搜索测试负载均值 3.6）；Mac 应用热启动与内存数据来自 `0.9.3-beta1` 正式构建的 5 次热启动。

| 测量项                                                     |          中位数 |
| ---------------------------------------------------------- | --------------: |
| 10,000 篇笔记切换笔记本（全部笔记 / 大笔记本 / 小笔记本）  | 14 / 17 / 20 ms |
| 10,000 篇笔记列表滚动帧时间（60 Hz，超过 20 ms 占比 0.1%） |           17 ms |
| 按键到编辑器绘制完成（20 KB / 100 KB 分栏模式）            |      16 / 20 ms |
| 按键到实时预览更新完成（20 KB / 100 KB 分栏模式）          |      24 / 25 ms |
| 10,000 篇笔记全文搜索按键到结果渲染（Worker RPC P95 4 ms） |           50 ms |
| 打开 20 KB / 100 KB 笔记到编辑器显示内容                   |      39 / 44 ms |
| 打开 100 KB 笔记到首标题与首张 Mermaid 图表渲染            |           94 ms |
| 1,000 / 10,000 篇笔记时窗口就绪（6 个启动块，8 个文件）    |    180 / 214 ms |
| 5 MB 笔记 SQLite 冷打开 / 热搜索                           |  3.67 / 2.32 ms |
| Mac 应用热启动到首帧                                       |          579 ms |
| 空闲时内存占用                                             |          163 MB |

## 功能

以下列表以当前源码为准；可下载版本包含哪些内容，请查看[发布说明](https://github.com/devot-notes/devot/releases)。

### 整理

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/organise-dark.webp">
    <img src="docs/images/organise.webp" alt="Devot：在笔记标题栏把笔记归入笔记本，修改状态并添加标签。">
  </picture>
</p>

- 可嵌套、带图标的笔记本，带颜色的标签，笔记状态（无、进行中、搁置、已完成、已放弃），置顶和废纸篓。
- 可以把任意笔记本作为专注工作区打开，只显示其中的笔记、子笔记本、状态和标签。
- 支持带 front matter 的模板，可预设标题、笔记本、标签和状态，并支持 `{{date}}` 等占位符。
- 根据你选择的每日模板生成“今天的笔记”，并可从菜单栏新建快速笔记。
- 笔记本可以显示为列表、页面预览画廊，或带有每张卡片任务进度的状态看板。
- 对笔记列表排序和筛选；多选笔记后可一起移动、加标签、导出或移到废纸篓。

### 写作

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/write-dark.webp">
    <img src="docs/images/write.webp" alt="Devot：在 Markdown 编辑器中输入带行内公式的句子，旁边的实时预览同步渲染公式。">
  </picture>
</p>

- Markdown 编辑器提供仅编辑、分栏和仅预览三种模式，支持同步滚动和专注模式。
- 书写模式会在输入时直接渲染格式，只在光标所在元素上显示 Markdown 语法。
- 可调整宽度的笔记检查器，包含大纲、信息和历史，并显示字数和字符数。
- 安全的实时预览：支持 GitHub 风格 Markdown、代码块语法高亮、数学公式、Mermaid 与 PlantUML 图表、Markmap 思维导图、emoji、提示块、任务列表，以及点击后才加载的 YouTube 和 Vimeo 嵌入。
- 自包含的 HTML 文档笔记，在无网络访问的离线沙盒中渲染。
- 以键盘为先的表格：用 Tab 在单元格之间移动，添加、重排和对齐行列，并格式化表格。
- 支持粘贴和拖入图片与附件，显示文件大小，并内置图片查看器。
- 查找与替换支持区分大小写和正则表达式，另有多光标、行命令和斜杠命令。
- 可在 **设置 > 编辑 > Vim 模式** 中开启 Vim 键位。
- 修订历史会在你停止输入时保存快照，可以查看并恢复任意早期版本。

### 查找与关联

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/find-dark.webp">
    <img src="docs/images/find.webp" alt="Devot：输入两个方括号链接一篇笔记，然后搜索并打开被链接的笔记，其预览列出了链接到它的笔记。">
  </picture>
</p>

- 全文搜索支持查询限定词（笔记本、标签、状态、置顶、标题、正文以及 `-` 排除），并可把搜索保存到侧边栏。
- 用 `property:owner` 查找包含该属性的笔记，用 `property:ready=false` 匹配单值，或用 `property:"owner=Bo Chen"` 匹配值或列表项。键名和值区分大小写。与表格一样，笔记开头的 YAML 属性区须在前 8,192 个字符内结束，重复的键取最后一项。用 `-property:owner` 查找缺少该属性的笔记。
- 在 `link:` 后粘贴复制的笔记链接，即可找到引用它的笔记。也可以用 `link:ID` 查询，或用 `-link:ID` 排除引用它的笔记。已保存的搜索和关系图筛选都支持这个条件，即使目标笔记已被删除。要搜索字面原文，请给整个词加引号。
- 在 Mac 上，从命令面板选择**显示任务**，即可逐条查看整个资料库或当前工作区的任务。可切换未完成、已完成和全部任务，点选一行跳到笔记中的对应位置。列表最多显示 200 项。
- 保存搜索 `has:todo`，即可随时查看含未完成任务的笔记。用 `has:done` 查看含已完成任务的笔记，或用 `has:task` 查看含任意任务的笔记。两种状态都有的笔记会同时符合这两种筛选条件。还可以组合筛选，例如 `has:todo property:phase=active`。
- 用 `task:发布` 搜索任务行，`task-todo:(设计 OR 开发)` 筛选未完成任务，`task-done:"发送报告"` 筛选已完成任务。可以叠加笔记本、标签和排除条件。已保存的搜索也会按新语法执行。要搜索字面原文，请给整个词加引号，例如 `"task-todo:release"`。
- 用 `line:(设计 发布)`、`block:(设计 发布)` 或 `section:(设计 发布)` 要求两个词出现在同一行、同一个 Markdown 块或同一章节中。章节从标题开始，到下一个标题前结束。`line:(发布 -草稿)` 允许其他行出现“草稿”。这些筛选会跳过文档头部的属性区。
- **意思相关**（Related by Meaning）在关键词结果下方显示语义匹配，在系统提供时使用设备端句子模型，不需要 AI 服务商或网络连接。
- **图片文字搜索（OCR）** 可以在 Mac 和 iPhone 上按截图、收据和照片中的文字找到笔记；识别在设备上完成，不会修改笔记，也不会同步提取出的文字。
- 用 `[[` 链接笔记，查看反向链接和未链接的提及，嵌入笔记，并在关系图中探索笔记之间的联系。
- 在关系图的「控制面板 → 最短链接路径」中选两篇笔记。启用「跨画布查找」可以找到被当前筛选隐藏的中间笔记。展开某一步可跳到引用行，也可以把整条路径复制为 Markdown。[查找范围和限制](docs/graph.md#following-the-evidence)
- 打开 PDF 附件，点「查找与摘录」，选中文字后点「追加摘录到笔记」，即可插入带页码链接的 Markdown 引用。在「PDF 目录」中选择摘录可重新定位原文。Mac 上遇到没有可选文字的扫描页，可以点「识别本页文字」。每次只在本机识别当前页，摘录前请核对结果。
- 用 `devot://` 链接从其他应用打开笔记。
- 命令面板可执行命令和搜索笔记，键盘快捷键可自定义。

### 外观与语言

- 浅色、深色或跟随系统外观，每种模式可分别选择主题。
- 内置主题：Default、Ivory 和四款渐变主题（Dawn、Tide、Sage、Ember），也可以使用系统强调色。
- 应用、笔记和代码可分别设置字体，可从内置字体、已安装的系统字体或导入的字体文件（TTF、OTF、WOFF 或 WOFF2）中选择。
- 可调节玻璃窗口的透明度。
- 编辑器支持 macOS 文本服务：查询和朗读。
- Mac 和 iPhone 均支持英文和简体中文（**设置 > 通用 > 应用语言**，下次启动时生效）。

### 导入与导出

- 可把 Markdown 文件、Markdown 文件夹（含图片）、HTML 文件、Notion 的 Markdown 导出或 Bear TextBundle 导入笔记本；导入文件之间的链接会变成笔记链接。
- 在 Mac 上导入 Obsidian 库，保留笔记属性，并把 Canvas 文件转换为笔记。
- 把单篇笔记、选中内容、笔记本或整个资料库导出为 Markdown 或 HTML；把笔记导出为 PDF；打印。
- **在网页上共享**（Share on Web）发布一个加密的只读网页并设定过期时间；解密密钥只存在于链接中。
- 用 [Grok Bot 阅读收件箱](connectors/grok/README.md)收集 X 上的文章，并在任何连接了 Devot 的智能体中取用。
- 保留一个与所有笔记实时双向同步的 [Markdown 镜像](#markdown-镜像)文件夹。

### 同步与安全

- 通过你自己的 iCloud 或自行部署的中继（[docs/sync-relay.md](docs/sync-relay.md)）在 Mac、iPhone 和 iPad 之间进行端到端加密同步：每条记录在离开设备前就已加密。
- 使用同一 Apple ID 的设备通过 iCloud 钥匙串获得密钥；其他情况下用配对码连接设备。
- 每天自动进行本地备份，可一键恢复（**Devot > 备份…**）。
- 本地日志和错误只记录代码和 ID，从不记录笔记内容。
- 本地活动热力图显示你何时在写作；使用事件只保存在你的 Mac 上，可在 **设置 > 使用情况** 中查看。

### 应用数据文件夹

在 Mac 上，Devot 把所有数据保存在 `~/Library/Application Support/io.github.jma49.devot`：笔记数据库（`devot.sqlite`）、每日备份（`backups/`）、日志（`logs/`）以及本地设置。
开发构建使用单独的文件夹（[`docs/development.md`](docs/development.md)）。

### 按你的方式使用 AI

- 内置本地 MCP 桥接，支持 Claude Code、Codex、Claude Desktop、Antigravity CLI 和其他 MCP 客户端，且严格限定在你主动开放的笔记本内（[设置方法见下文](#claude-与其他-mcp-客户端)）。
- **用 AI 编辑**（Edit with AI）可以润色、校对、总结或重组选中内容，应用前先展示可审阅的差异。
- **问问笔记**（Ask Your Notes）以流式方式给出回答并附上来源笔记的链接，只搜索允许 AI 访问的笔记本。
- 自带服务商：Anthropic、任意 OpenAI 兼容接口（包括本地模型服务器），或在 Mac 上使用已安装并登录的 Claude Code 或 Codex CLI。
- **检查更改**（Review Changes）让你逐条接受或撤销智能体所做的编辑。
- **建议续写**（Suggest Next Edit）在光标处以灰色幽灵文本提供续写建议，按 Tab 接受。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/cards-1-dark.webp">
    <img src="docs/images/cards-1.webp" alt="Devot：主题在 Tide、Dawn 和 Sage 之间切换，旁边是专注模式隐藏并恢复笔记列表。" width="100%">
  </picture>
  <br><sub>主题 · 专注模式</sub>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/cards-2-dark.webp">
    <img src="docs/images/cards-2.webp" alt="Devot：用 Tab 在 Markdown 表格的单元格之间移动并添加一行，旁边是用命令面板把笔记设为已完成。" width="100%">
  </picture>
  <br><sub>用 Tab 编辑的表格 · 命令面板</sub>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/cards-3-dark.webp">
    <img src="docs/images/cards-3.webp" alt="Devot：修订历史恢复笔记最早的版本并撤销恢复，旁边是用每日站会模板新建的笔记。" width="100%">
  </picture>
  <br><sub>修订历史 · 模板</sub>
</p>

## Claude 与其他 MCP 客户端

Claude Code、Codex、Claude Desktop、Antigravity CLI（`agy`）以及其他 stdio MCP 客户端都可以通过 Devot 直接处理你的笔记。
无需额外安装任何东西：客户端运行的是 Devot 自身二进制文件中的一个小型桥接程序（`--cli mcp`），它只与这台 Mac 上正在运行的应用通信。
智能体的编辑会实时合并到已打开的笔记中，不会移动你的光标，也不会打乱你的撤销历史。
带截图的分步说明和故障排查见 [AI 工具指南](https://devot.online/docs/ai-tools)。

在已允许 AI 访问的笔记本中，打开命令面板，选择**新建智能体计划**。可以把笔记链接拖给已连接的客户端，也可以用**拷贝智能体交接说明**复制链接和说明，不含正文。也可右键点击单篇笔记来拷贝交接说明。在侧栏的「智能体」旁点击历史记录图标，即可查看本次会话的活动。链接本身不授予访问权限。客户端更新当前笔记时，点击工具栏中短暂显示的提示即可查看修订历史。

**只有开启了“允许 AI 访问”的笔记本才可见。**
在侧边栏中右键点按笔记本，选择 **允许 AI 访问**（Allow AI Access，带有闪光标记）。
该设置按笔记本生效：子笔记本需要单独开启。
废纸篓中的笔记和未归入笔记本的笔记永远不可见。

**设置 > 集成 > AI 工具** 会显示有多少笔记本允许访问，点按 **选择…** 可一次更新多个（也可以在命令面板中使用 **为多个笔记本设置 AI 访问…**，支持撤销）。

| 工具              | 作用                                                 |
| ----------------- | ---------------------------------------------------- |
| `list_notebooks`  | 列出开启了允许 AI 访问的笔记本                       |
| `search_notes`    | 全文搜索，支持查询限定词和摘要片段                   |
| `read_note`       | 读取笔记的 Markdown 和元数据                         |
| `list_tags`       | 列出 AI 可访问笔记上的标签                           |
| `create_note`     | 在允许的笔记本中创建 Markdown 或 HTML 笔记           |
| `update_note`     | 更新标题、整篇正文或精确补丁、所属笔记本、标签和状态 |
| `propose_edits`   | 提交最多 50 篇笔记的 Markdown 补丁，等待本机审核     |
| `append_to_note`  | 在某个标题下或笔记末尾追加或前置文本                 |
| `trash_note`      | 把笔记移到废纸篓（可恢复）                           |
| `create_notebook` | 创建一个已开启允许 AI 访问的笔记本                   |

有写入权限时，可通过 `propose_edits` 或 `POST /v1/proposals` 提交提案，例如 `{"edits":[{"id":"NOTE_ID","patches":[{"find":"草稿","replace":"定稿"}]}]}`。每篇笔记只能出现一次，原文与修改后内容总计不超过 1 MiB。返回的待审核 ID 只表示已收到提案。用户可在五分钟内在 Mac 上查看差异并批准。Devot 逐篇检查版本和权限，跳过有改动或已撤权的笔记。结果窗口提供五分钟内撤销的选项，撤销时会跳过批准后又被修改的笔记。

在 Mac 主窗口的命令面板选择**显示智能体活动**，可查看本次会话最近 100 条直接写入尝试和批量操作结果。展开一条记录即可查看相关笔记、笔记本变动和版本号。“部分已应用”表示部分步骤已保存，例如笔记正文写入成功，但随后更新标签失败。资料库工作进程重启时会清空这份列表。

其他编辑工具的修改直接生效。Devot 会将之前的版本保存到修订历史中。

### 设置

打开 **设置 > 集成**，为 Claude Code、Codex、Claude Desktop 或 Antigravity CLI（`agy`）选择 **连接**。
Devot 会先预览将要写入的配置改动或命令，保留文件中的其他内容，并在旁边保存一份备份。
令牌保存在你的钥匙串中，从不写入客户端配置文件。
请先把 Devot 安装到“应用程序”文件夹：应用从磁盘映像运行时，**连接** 会等待。
连接完成后重启客户端。

连接器卡片末尾的 **手动设置** 提供可复制的配置，适用于任何客户端。
在默认的 Mac 安装下：

```sh
# Claude Code
claude mcp add --scope user devot -- /Applications/Devot.app/Contents/MacOS/devot --cli mcp

# Antigravity CLI
agy mcp add devot -- /Applications/Devot.app/Contents/MacOS/devot --cli mcp
```

```toml
# ~/.codex/config.toml
[mcp_servers.devot]
command = "/Applications/Devot.app/Contents/MacOS/devot"
args = ["--cli", "mcp"]
```

### 为 AI 工具在后台启动

AI 工具需要 Devot 正在运行。
当 Devot 未打开而客户端调用了某个工具时，Devot 会在后台启动：没有窗口，也没有程序坞图标，只在菜单栏显示一个带 **退出 Devot** 的图标。
如果 10 分钟内没有请求（且你没有打开窗口），它会自动保存并退出，下次有请求时再启动。

在 **设置 > 集成 > AI 工具** 中可以查看后台运行状态、关闭 **在后台启动**（关闭后，Devot 未运行时会返回 `E_MCP_BACKGROUND_START_OFF`）、切换 **允许 AI 工具**，或把 **权限** 在 **只读** 和 **读写** 之间切换。
这些开关都不会启用本地 HTTP API，它有自己的开关和令牌。
日志只记录错误代码和 ID，从不记录笔记文本。

## 收集、命令行与 Markdown 镜像

### 随时随地收集

- **系统共享菜单：** 在 Mac、iPhone 或 iPad 上把文字、链接和图片发送到 Devot。
- **iPhone 快捷指令和小组件：** 使用 **添加到 Devot** 和 **打开今天的笔记** 快捷指令操作，或从小组件、控制中心打开今天的笔记。
- **收集链接（`devot://capture`）：** 从快捷指令或启动器打开 `devot://capture?title=…&text=…&url=…`，即可预填快速收集窗口；按 `⌘↩` 保存或取消，链接永远不会悄悄创建笔记。所有字段都是可选的并需要百分号编码，`url` 必须是 `http` 或 `https`。
- **浏览器剪藏扩展（Chrome 和 Firefox）：** 运行 `pnpm install` 和 `pnpm clipper:build`。
  在 Chrome 中，打开 `chrome://extensions` 并开启开发者模式，点按 **加载已解压的扩展程序**，选择 **clipper/dist/chrome**。
  在 Firefox 中，打开 `about:debugging#/runtime/this-firefox`，选择 **临时载入附加组件**，再选择 **clipper/dist/firefox/manifest.json**（临时安装在 Firefox 关闭前有效；长期安装需要签名）。
  安装后，允许扩展打开 Devot（或在设置页点按 **在 Devot 中打开**）。核对两边的代码后，在 Devot 中点按 **连接**。连接成功前，请勿关闭设置页。
  已连接的浏览器可以查看笔记本名称、保存新剪藏，没有笔记本也能保存。无需 API 令牌或 AI 访问权限。连接新浏览器会替换旧连接，可在 **设置 > 集成 > 网页剪藏** 中断开。仍可选择手动设置本地 API。
  在剪藏设置中开启 **允许下载图片**，即可把图片嵌入笔记（无法下载的图片保留为网页链接）。
  令牌只保存在当前浏览器配置文件中，不会同步。

### 命令行工具（`devot`）

（安装在“应用程序”文件夹后）开启 **设置 > 通用 > 命令行工具**，即可链接 `/usr/local/bin/devot`：

```sh
devot                                            # 启动或切换到 Devot
devot notes.md --notebook Inbox                  # 把 Markdown 文件导入某个笔记本
devot append --today --heading Tasks "- Ship it" # 在某个标题下追加（支持 --prepend / --stdin）
devot export doc.md -o doc.pdf                   # 把独立的 Markdown 文件导出为 PDF 或 HTML
```

### Markdown 镜像

**设置 > 镜像**（或命令面板中的 **选择 Markdown 镜像文件夹…**）会让你选择的文件夹始终保持最新，以纯 Markdown 文件保存所有笔记：每个笔记本一个文件夹，每篇笔记一个文件，图片放在 `attachments` 文件夹中。
外部编辑器、`grep`、Git、聚焦搜索和脚本都可以直接读取你的资料库，无需手动导出；导入这个文件夹会得到同样的笔记。
模板和废纸篓不会被镜像；**包括附件**（默认开启）控制是否复制图片。

开启 **读回外部编辑**（Bring Back Outside Edits）后，也可以在其他应用中编辑镜像文件：外部编辑会合并回笔记（包括 front matter 中的标题、标签和状态，图片链接保持不变），同时保留修订历史和同步。

- 外部编辑过的文件永远不会被悄悄覆盖：当 **读回外部编辑** 关闭，或 Devot 与外部应用都修改了同一篇笔记时，Devot 会把外部文件重命名为 `<name> (edited outside Devot).md`，通知你，然后写入自己的版本。文件夹中不由 Devot 管理的文件永远不会被改动。
- 如果文件夹不可用（例如移动硬盘被拔出），镜像会暂停，重新可写后自动恢复。
- 如果 `.devot-mirror.json` 丢失或损坏，镜像会暂停，直到你重新选择文件夹（或恢复该文件），之后会认领匹配的文件而不会重复创建。

## Mac 上的插件

打开 **设置 > 插件 > 官方插件**，可以浏览、安装和更新官方插件，也可以从本地文件夹或 ZIP 压缩包安装插件。
在你批准之前，Devot 会列出插件申请的每一项权限，并在沙盒中运行插件。
插件可以添加主题、命令、预览渲染器，以及导入或导出格式。

欢迎贡献自己的插件或喜欢的配色主题！
可以使用[插件开发套件](plugin-kit/README.md)（`devot-plugin new`、`devot-plugin new my-theme --template theme`、`validate`、`pack`）快速脚手架，或直接从[插件模板](plugins/examples/starter-plugin/README.md)和[主题模板](plugins/examples/starter-theme/README.md)开始。
完整的开发、校验、打包和提交流程见 [`CONTRIBUTING.md`](CONTRIBUTING.md)，也可以直接通过[插件或主题提交表单](https://github.com/devot-notes/devot/issues/new?template=plugin_theme_submission.yml)申请上架官方插件。

## 限制与边界

为了保持本地优先、无需账号，Devot 做了一些有意的取舍：

- **目前仅支持 Apple 平台：** 桌面端需要 macOS 15 或更高版本（Apple Silicon 或 Intel），iPhone 和 iPad 需要 iOS 26 或更高版本。暂不支持 Windows 和 Linux。
- **没有 Devot 账号，也没有托管的同步中继：** 同步通过你自己的 iCloud，或你在 Cloudflare Workers 免费版或 Node 上部署的中继进行（[docs/sync-relay.md](docs/sync-relay.md)）。Devot 不提供托管的同步服务器。
- **MCP 仅限本机：** MCP 桥接通过 stdio 在 Mac 应用内部运行，只与这台 Mac 上的 Devot 通信。没有托管的 MCP 服务器，也没有公开端点。
- **插件只在 Mac 上运行：** iPhone 和 iPad 不执行插件，但可以显示从 Mac 同步过来的、已保存的插件绘图。
- **无远程崩溃上报或遥测：** Devot 不会向 Devot 的服务器发送任何崩溃报告或遥测数据。结构化日志仅保留在本地，可按需通过 **帮助 > 导出诊断信息** 手动导出。
- **试用与许可证边界：** 签名发布版包含完整的 30 天试用。试用结束后，阅读、关键词搜索、复制和导出永久可用；编辑、同步、语义搜索和 AI 需要一次性许可证（同时最多三台设备，适用于所有版本）。自己构建的版本不检查许可证，但没有签名安装包和自动更新。

## 开发

完整的环境要求、脚本、源码结构、iOS 模拟器设置和 CI 细节见 [`docs/development.md`](docs/development.md)。
简要来说：

```sh
pnpm install
pnpm dev      # 以热重载方式运行应用
pnpm check    # 在本地运行完整的 CI 检查
```

仓库中的主要参考资料：

- 性能测试方法和本地基线：[`docs/benchmarks/README.md`](docs/benchmarks/README.md)
- 发布流程和本地签名：[`docs/releasing.md`](docs/releasing.md)
- 面向搜索引擎和问答引擎的仓库摘要：[`llms.txt`](llms.txt) 和 [`docs/seo/README.md`](docs/seo/README.md)

## 参与贡献

如果 Devot 适合你的工作方式，欢迎 **为仓库点亮 Star**，既能关注新版本，也能帮助更多人发现这款本地优先、无需账号的笔记应用。

参与或基于 Devot 进行开发的方式：

- 在 [GitHub Issues](https://github.com/devot-notes/devot/issues) 中**报告问题或提出改进建议**。
- **Fork 仓库**，从源码构建 Devot，自行部署或定制[同步中继](docs/sync-relay.md)（`relay/`），打包[浏览器剪藏扩展](clipper/)，或把代码贡献回来。
- **贡献插件或你喜欢的主题：** 使用[插件开发套件](plugin-kit/README.md)、[插件模板](plugins/examples/starter-plugin/README.md)或[主题模板](plugins/examples/starter-theme/README.md)开发自定义主题、命令、预览渲染器或导入/导出格式，并按照 [`CONTRIBUTING.md`](CONTRIBUTING.md) 分享或提交到官方插件。

提交拉取请求：

1. Fork 仓库，并从 `main` 创建分支。
2. 阅读 [`CLAUDE.md`](CLAUDE.md) 中的贡献规则（测试先行、测试中使用真实 SQLite、翻译目录之外不出现 CJK 字符、设计令牌）。
3. 推送前在本地运行 `pnpm check`，确保格式化、lint、类型检查、单元测试和策略测试、UI 测试以及 Rust 检查全部通过。
4. 用 Conventional Commits 格式的标题（`feat:`、`fix:`、`test:`、`docs:`、`refactor:`、`chore:`）提交拉取请求。

所有改动只能在 CI 通过后通过拉取请求进入 `main`，`pre-push` 钩子会阻止直接推送到 `main`。

## 安全

请按照 [`SECURITY.md`](SECURITY.md) 的说明，通过 GitHub 的 Security 标签页私下报告安全漏洞。
不要为安全问题创建公开的 issue 或拉取请求。

## 许可证

[FSL-1.1-MIT](LICENSE)：除用于竞争性商业产品外，你可以出于任何目的使用、修改和分享 Devot。
每个版本在发布两年后转为 MIT。
v1.0.4 及之前的版本以 MIT 发布，并继续保持 MIT。

Devot 包含完整的 30 天试用。
试用结束后，你仍然可以阅读、按关键词搜索、复制和导出笔记；编辑、同步、语义搜索和 AI 需要许可证。
一次性购买即可在所有版本中同时解锁最多三台设备。

由于源码公开，付费是自愿的：自己构建的版本（[`docs/development.md`](docs/development.md)）不检查许可证，所有功能都可以使用。
只要你不出售它、不把它作为竞争产品提供，并且分享 fork 时不使用 Devot 的名称或图标，就可以免费使用和修改。
自己构建的版本没有签名安装包和自动更新；许可证收入用于支持这些服务以及 Devot 的持续开发。
