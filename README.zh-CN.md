# Edict · 多智能体协作编程工作站

[English](README.md) | 中文

> 下载：[最新版本（Releases）](https://github.com/Logosss1/Edict_Court/releases/latest) · 旧的 0.x 桌面封装版本见 [历史 Releases](https://github.com/Logosss1/Edict_Court/releases) 与 `v0.3.2` 及更早的标签。

**说清要做什么，Agent 在独立的 git 工作树里规划、编写、审查，你最后验收并合并一次。**

Edict 是一款 **Apple Silicon Mac** 上的桌面 AI 编程工作台。每个任务在自己的分支和工作树里做，看完改动、点 **验收并合并** 之前，你手上的文件不会被改动。规划 → 审查 → 执行的协作方式来自 [EDICT](https://github.com/cft0808/edict) 的三省六部。

![工作台](docs/screenshots/workbench.png)

## 3.0 有什么新变化

- **一个任务只做一次决定。** 默认不再先细问、不再开工确认、普通命令不再逐条询问。任务只在高风险命令和最后的 **验收并合并** 时停下等你。
- **两种做法。** **单人**：一个 Agent 直接读写文件、跑命令。**制衡**（默认）：一个模型写计划，另一个审查，通过后分头执行，最后对照验收标准检查。规划、审查、执行可以各用不同的模型。
- **自动查找模型。** 首次打开会自己找模型（见下方「模型」），首屏也可以点 **自动查找**。
- **主界面 4 屏，设置 3 页。** 任务、历史、审计、使用说明；设置只有模型、权限与运行、高级。
- **冲突留在工作树里。** 合并有冲突时，主工作区不动，冲突标记放进任务的工作树。用 **在编辑器中打开**（Cursor / VS Code / Zed）改好后再合并。
- **运行中随时纠偏。** 在输入框给正在做的任务发 **追加指示**；任务卡住时打开 **查看原因**。

## 三步上手

1. 打开 Edict，它会自己找模型，找不到会告诉你。
2. 打开项目文件夹（⌘O），任意本地 git 仓库都可以。
3. 说说要做什么，选 **单人** 或 **制衡**，点 **开始**（⌘↵）。做完看改动，点 **验收并合并**。

![验收并合并](docs/screenshots/accept-merge.png)

## 模型

Edict 按下面的顺序查找，用找到的第一个：

1. 登录 shell 里的 API Key：Anthropic、OpenAI、DeepSeek、Kimi、Qwen、GLM。
2. 这台 Mac 上已安装并登录的 Claude Code。
3. 这台 Mac 上已安装并登录的 Codex。
4. 本机运行的 Ollama 或 LM Studio。

用 Claude Code 或 Codex 时不需要 API Key：Edict 把命令行工具当作模型调用，用的是你自己的订阅额度。它们不带自己的工具运行，读写文件和执行命令都经过 Edict 的权限。以上都没有时，在 **设置 › 模型** 手动添加：支持 OpenAI Chat Completions、OpenAI Responses 和 Anthropic Messages 协议的任意兼容服务。Key 用钥匙串中的密钥加密保存。

规划和审查需要上面这类模型。Gemini CLI 等 ACP 智能体只能执行子任务（**设置 › 高级 › 外部智能体**）。

## 朝堂视图（可选）

以前版本的像素宫廷仍然保留，作为同一批任务的可选视图，按 ⌘J 切换。旨意、奏折等宫廷用语只在朝堂视图里使用。

![朝堂视图](docs/screenshots/court.png)

## 安装（Apple Silicon）

从 [Releases](https://github.com/Logosss1/Edict_Court/releases/latest) 下载 `Edict-3.0.0-arm64.dmg`，把 Edict 拖进「应用程序」（[详细说明](docs/INSTALL_MAC.md)）。**安装包未用开发者 ID 签名、未公证**：首次打开需在「系统设置 → 隐私与安全性」中点「仍要打开」。暂无 Intel 版本。

## 从 2.1.1 升级

- 已有任务、模型服务和你设过的权限都保留，旧的完整三省任务仍能打开。
- **已有的定时旨意升级后不再运行。** 记录还在数据目录里，但没有管理入口。
- 已移除：定时旨意、旨库模板、天下要闻、小任务、技能面板、流程设计器、朝堂议政，以及新建完整三省任务。
- 三处默认权限有变化，见 [docs/SECURITY.md](docs/SECURITY.md)。
- 2.1.1 和 3.0.0 共用同一个数据目录（`~/Library/Application Support/Edict/EdictData`），请依次打开，不要同时运行。

完整说明见 [RELEASE_NOTES.md](RELEASE_NOTES.md)。

## 从源码构建

```bash
npm install
npm run build            # esbuild 打包 main / preload / renderer 到 dist/
npx electron dist        # 运行
npm test                 # 单元 + 集成测试（mock 模型）
npm run typecheck        # 类型检查
npm run e2e              # 工作台端到端检查（先 npm run build）
npm run package:mac      # 组装 Edict.app（arm64）、ad-hoc 签名、生成 zip + DMG
```

`package:mac` 需要官方的 `electron-v44.4.5-darwin-arm64.zip`（放在 `deps/`，或设置 `ELECTRON_DARWIN_ZIP`）。在 macOS 上使用 `codesign` 与 `hdiutil`。其他检查见 [docs/TESTING.md](docs/TESTING.md)。

## 文档

- [docs/STATUS.md](docs/STATUS.md) — 现状与已知限制
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — 运行时、状态机、编排、像素场景生成
- [docs/SECURITY.md](docs/SECURITY.md) — 权限、路径边界、数据位置、外发范围
- [docs/TESTING.md](docs/TESTING.md) — 测试与验证方法

## 许可证

MIT。第三方组件见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
