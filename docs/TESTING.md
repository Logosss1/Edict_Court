# 测试与验证

自动化测试中的模型回复全部来自 mock，结果不等于真实模型下的验收。真实模型见下文。

## 运行方法
```bash
npm test                                  # 单元 + 集成：tests/*.test.ts
npm run typecheck                         # 类型检查，覆盖 src/
npm run build                             # E2E 启动的是 dist/，先构建
npm run e2e                               # 工作台端到端（= npx tsx e2e/slim.ts）
npx tsx e2e/court-smoke.ts                # 朝堂冒烟
npx tsx e2e/measure.ts                    # 一个任务要停几次（应为 1，改动合进主工作区）
MODE=slim npx tsx e2e/measure-firstrun.ts # 首次打开到提交第一个任务要几步（需要 11434 端口空闲）
```
- 截图目录由 `SHOTS` 指定，默认在 `/tmp` 下，不写进仓库。每个脚本都用临时数据目录，不碰你的数据。
- 3.0.0 的结果（macOS）：单元 + 集成 288 项，286 通过、0 失败、2 跳过；`e2e/slim.ts` 13/13；`measure.ts` 决定次数 1。

## 单元与集成测试
- `tests/mockLlm.ts` 是按角色脚本化回复的 HTTP 服务，逐字节输出 OpenAI Chat、Anthropic Messages、OpenAI Responses 三种 SSE 流，测试走真实线协议。
- 覆盖：状态机与编排（封驳、局部重试、重启恢复、预算关卡）、权限与路径边界、执行层与命令快照、SQLite 存储、思考程度与回答参数、HTML 预览、MCP、LSP、ACP、任务工作树（真实 git，含冲突放进工作树）、联网与搜索、命令沙箱、需求对照、外部智能体与排班、模型自动查找、Claude Code / Codex 命令行模型（假命令行）。
- `tests/slim-verify.test.ts`：已有模型配置不受自动查找影响；制衡的规划、审查、执行各用自己的模型；两个任务同时开着，合并或放弃一个不影响另一个；放弃任务不动主工作区原有的未提交改动；高风险命令仍要确认。
- 真实 `sandbox-exec` 测试只在 macOS 上运行；本机装有 `pyright-langserver` 时另跑真实语言服务器。

## 端到端 UI
用 Playwright 驱动真实 Electron：`e2e/slim.ts` 检查首屏只有单人 / 制衡、工作台不出现宫廷用语、自动查找没找到时草稿保留、侧栏 4 屏与设置 3 页、手动加模型、一个任务只停一次「验收并合并」并合进主工作区、内置编辑器和「在编辑器中打开」，最后检查前端没有运行时错误。

## 从 2.1.1 升级
```bash
hdiutil attach -nobrowse -readonly Edict-2.1.1-arm64.dmg
npm run build && npx tsx e2e/upgrade-from-2.1.1.ts      # 或 NEW_APP=release/stage/Edict.app 测打好的包
hdiutil detach /Volumes/Edict
```
用 2.1.1 建任务（跑完并合并）、模型服务、定时旨意，把权限改成「询问」，再用新版打开同一个数据目录核对：任务、汇报、改动、模型服务与 Key、权限保留，旧的定时旨意不触发。

## 真实模型
```bash
npx tsx e2e/real-cli.ts                   # 用本机已登录的 Claude Code（默认 sonnet）跑单人和制衡任务到合并
EDICT_BASE_URL=https://api.deepseek.com EDICT_API_KEY=sk-... EDICT_MODEL=deepseek-chat \
EDICT_PROTOCOL=openai-chat EDICT_TIER=lite npx tsx scripts/verify-real.ts
```
在本机用你自己的登录或 Key 执行，会产生少量用量。完成后检查真实产物、节点记录与审计链。

## 安装包
```bash
ELECTRON_DARWIN_ZIP=<electron-v44.4.5-darwin-arm64.zip> npm run package:mac
./release/stage/Edict.app/Contents/MacOS/Edict --smoke-test --edict-data-dir=$(mktemp -d)   # 输出 [smoke] ok
```
`package:mac` 会先清空 `release/`。
