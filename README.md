# ProxyTalk

ProxyTalk 是一个面向 Windows x64 的本地微信回复助手。它把一个微信聊天绑定为一个“项目”，持续读取这个聊天的新消息，再结合项目提示词、项目摘要、只读 Skill 和经授权的 MCP 工具生成一份可编辑草稿。

草稿只能复制，或在严格校验当前微信聊天后填入空白输入框。ProxyTalk 不会点击发送按钮、不会模拟 Enter，也不提供自动发送。

> 当前版本：`V0.0.3`（应用内部 SemVer 为 `0.0.3`）。当前只支持一个已经登录的个人微信账号和 WeChat 4.x。微信升级可能改变数据库或 UI Automation 结构；遇到不兼容时应用会明确报错，不会修改微信原始数据库。

## 主要能力

- 自动发现常见位置下的 `xwechat_files/*/db_storage`，也可手动选择账号目录。
- 在用户明确点击后，从正在运行的 `Weixin.exe` 中查找并校验 SQLCipher 密钥；密钥使用当前 Windows 用户的 DPAPI 加密保存。
- 通过 WAL 一致快照只读解密会话、联系人、消息和媒体索引；明文快照仅存在于应用临时目录，用完立即清理。
- 使用重叠时间窗口、分片游标和稳定来源键补读消息，同秒消息不会丢失，跨分片重复消息只保存一次。
- 新建项目、应用重启后补读以及首次发现的新分片都标记为“补读”，不会自动生成历史消息草稿。
- 单聊默认自动生成；群聊默认手动，可选择关键词、发送者或可靠解析到的 `@我` 触发。
- 连续消息按项目静默窗口合并。生成过程中出现新消息时，旧草稿会标为过期并基于最新上下文重新生成。
- 支持 OpenAI-compatible 与 Anthropic 模型连接，API Key 使用 DPAPI 保存。
- 支持图片、引用、链接、文件和可选本地语音转录。视觉模型直接接收图片；关闭视觉能力后优先使用 Windows 本地 OCR。
- 支持只读 `SKILL.md` 和其目录内引用的 Markdown、文本、JSON、YAML 资料；不会执行 Skill 脚本。
- 支持 stdio 与 Streamable HTTP MCP。声明为只读的工具可以自动调用；其他工具每次调用都必须逐项确认，确认只生效一次。
- 按项目和时间范围导出 Markdown、结构化 JSON 与独立 `media/` 目录。
- 通过签名的 Tauri updater 检查 GitHub Release，由用户确认后下载和安装更新。

不在首版范围内：多微信账号、macOS、企业微信 Webhook、腾讯文档、Excel、云同步、定时导出、Codex CLI 和自动发送。

## 使用流程

1. 打开全局设置，在“微信数据”中选择 `db_storage`，保持个人微信已登录并运行，然后点击“扫描并验证密钥”。某些电脑需要以管理员身份运行 ProxyTalk 才能读取微信进程。
2. 配置模型连接并测试。OpenAI-compatible 的 Base URL 可以填写服务根地址或 `/v1` 地址；远程服务必须使用 HTTPS，本机回环地址可以使用 HTTP。
3. 新建聊天项目，选择微信会话，设置项目摘要、回复口吻、触发规则、模型、Skill 和 MCP。
4. 保持监听开启。新消息进入后可直接编辑草稿，也可选择“更简短、更加礼貌、更随意、换一个”。
5. 点击“填入微信”后，在 8 秒内切回目标聊天并点击空白输入框。只有微信主窗口、聊天标题、当前焦点控件和空输入框全部通过校验时才会填入；否则使用“复制”。

项目名称可以自由修改；“当前微信聊天标题”必须与微信界面实际显示一致，它只用于填入前的安全匹配。

## 图片与语音

较新的 V2 微信图片需要一对 XOR + AES 密钥。在“微信数据”中保持微信运行、先打开几张普通图片，再点击“自动扫描图片密钥”；ProxyTalk 会优先尝试本地 `kvcomm` 派生，必要时扫描微信可写内存，并且只保存通过真实 V2 图片头和 JPEG 尾部验证的密钥对。密钥只以 DPAPI 密文保存，不会显示在界面或日志中。聊天区会直接显示可解密图片；图片缺失、过大或验证失败时会给出明确占位提示。通常图片目录会自动定位，也可在“运行偏好”中逐行添加额外图片搜索目录。

本地语音转录默认关闭。启用后需要配置一个本地命令，参数模板每行代表一个独立参数：

```text
-m
{model}
-f
{input}
```

- `{input}` 会替换为 ProxyTalk 临时生成的 WAV 文件绝对路径。
- `{model}` 会替换为设置中的本地模型路径。
- 命令必须把 UTF-8 纯文本写到标准输出；退出码非 0、超时或空输出均视为转录失败。
- WAV 和 OCR 临时文件在本次处理结束后立即删除；ProxyTalk 不会把语音交给云端转录服务。

## 导出格式

一次导出创建一个独立目录：

```text
ProxyTalk-项目名-YYYYMMDD-HHMMSS/
├─ chat.md
├─ chat.json
└─ media/
```

`chat.json` 使用版本化结构，包含项目元数据、导出范围、消息、引用和媒体关联；`chat.md` 中的媒体链接使用相对路径。找不到或无法解密的媒体会保留明确的不可用原因，而不会静默丢失整条消息。

## 架构

```text
React 对话编辑台
       │ Tauri command / event
Rust 桌面壳 ── WeChatInputBridge（只填入）
       │ 版本化 JSONL
Python DraftRuntime
       ├─ LocalWeChatSource
       ├─ SQLite RuntimeStore
       ├─ OpenAI-compatible / Anthropic
       ├─ SkillReader
       ├─ MCP adapter
       └─ Markdown / JSON exporter
```

`LocalWeChatSource` 的外部接口只暴露账号检测、聊天列表、增量消息和媒体解析；SQLCipher、WAL、分片、联系人映射、版本差异及去重均隐藏在模块内部。`DraftRuntime` 统一负责监听、触发、上下文、模型、工具审批、草稿状态和导出，前端不需要了解微信数据库实现。

运行状态保存在 `%APPDATA%\ProxyTalk\proxytalk.sqlite3`，DPAPI 密文保存在 `%APPDATA%\ProxyTalk\secrets\`，临时快照位于 `%LOCALAPPDATA%\ProxyTalk\Temp\`。日志不得包含数据库密钥、模型凭据或完整聊天正文。

## GitHub Actions：唯一构建入口

本仓库明确禁止在开发机执行本地构建或打包。定向回归测试和类型检查可以本地运行，但安装包与正式构建结果只认 GitHub Actions。不要在本地运行：

```text
pnpm build
pnpm build:renderer
cargo build
tauri build
PyInstaller
```

所有验收由 GitHub Actions 在 `windows-latest` 完成：

- Pull Request 与 `main` 推送：前端测试/类型检查、Python 测试、Rust fmt/clippy/test、渲染器编译和 sidecar 打包自检。
- `main` 推送：额外生成未签名 NSIS/MSI 快照，以 `proxytalk-windows-x64-<run_number>` 保存为 Actions Artifact，不创建正式 Release。
- 严格匹配 `^V\d+\.\d+\.\d+$` 的标签：校验标签版本与 `package.json`、Cargo、Tauri 元数据完全一致，并确认提交属于 `main` 后构建正式安装包和 updater 签名。

正式发布前，在 GitHub 仓库的 Actions secrets 中配置：

- `TAURI_SIGNING_PRIVATE_KEY`
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`

私钥和密码不得提交到仓库。Tauri updater 公钥已经写入 `src-tauri/tauri.conf.json`。首版没有默认配置付费 Authenticode 证书，因此 Windows 仍可能显示 SmartScreen 提示；这与 Tauri updater 自身的更新签名校验是两套机制。

`V0.0.3` 的发布顺序是：先让 `main` 的 CI 与快照工作流通过，再推送 `V0.0.3` 标签。Release 工作流会生成 `latest.json`，其中版本为 `0.0.3`，资产 URL 保留大写标签路径 `V0.0.3`。应用固定从下面的公开地址检查更新：

<https://github.com/sy118/ProxyTalk/releases/latest/download/latest.json>

## 隐私与来源边界

ProxyTalk 只面向用户本人有权访问的本机微信数据。它不会修改微信数据库，也不会把数据库密钥、图片 Key、API Key 或 MCP 凭据写入 SQLite、日志和导出文件。聊天正文只会在用户配置并触发模型生成时发送给所选模型服务；本地 OCR 和本地语音转录不上传内容。

本地 `wechat-decrypt/` 目录没有 LICENSE，仅作为行为和数据库结构研究参考，已被 `.gitignore` 排除。ProxyTalk 不提交该嵌套仓库，不复制其源码进入发布物，相关能力在本项目自己的深模块接口下独立实现。
