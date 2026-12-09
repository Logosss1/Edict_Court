# Edict - A Multi-Agent Collaborative Programming Workstation

English | [Chinese (Simplified)](README.zh-CN.md)

<p align="center">
  <a href="https://github.com/Logosss1/Edict_Court/releases/latest"><img src="https://img.shields.io/github/v/release/Logosss1/Edict_Court?display_name=tag&label=latest%20release" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20Apple%20Silicon-111827" alt="macOS Apple Silicon">
  <img src="https://img.shields.io/badge/Electron-44-47848F?logo=electron&logoColor=white" alt="Electron">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-22C55E" alt="MIT License"></a>
</p>

**Describe a task. Agents plan, write and review it in a git worktree. You accept and merge once.**

Edict is a desktop AI coding workbench for **Apple Silicon Macs**. Each task runs on its own branch in its own git worktree, so your working copy is not touched until you look at the changes and click **Accept & Merge**. The plan-review-execute flow comes from [EDICT](https://github.com/cft0808/edict)'s Three Departments and Six Ministries.

![The workbench](docs/screenshots/workbench.png)

## What's new in 3.0

- **One decision per task.** By default there is no clarifying-question round, no start confirmation and no prompt for routine commands. A task stops only for high-risk commands and for your final **Accept & Merge**.
- **Two ways to work.** **Solo**: one agent reads, writes and runs commands. **Checked** (the default): one model plans, another reviews, then the plan is carried out and checked against its acceptance criteria. Planner, reviewer and executor can each use a different model.
- **Models found for you.** On first launch Edict looks for a model on its own (see [Models](#models)). You can also click **Auto-Detect** on the first screen.
- **Four screens, three settings pages.** Tasks, History, Audit and Help. Settings has Models, Permissions & Runtime, and Advanced.
- **Conflicts stay in the worktree.** If a merge conflicts, your working copy is left alone and the conflict markers go into the task's worktree. Fix them with **Open in Editor** (Cursor, VS Code or Zed) and merge again.
- **Steer a running task.** Send a follow-up instruction from the input box, and open **Why is it stuck?** when a task is blocked.

## Quick start

1. Open Edict. It finds a model on its own, or tells you it found none.
2. Open a project folder (⌘O). Any local git repository works.
3. Describe the task, pick **Solo** or **Checked**, and click **Start** (⌘↵). When it is done, review the changes and click **Accept & Merge**.

![Accept & Merge](docs/screenshots/accept-merge.png)

## Models

Edict uses the first of these it finds:

1. An API key in your login shell: Anthropic, OpenAI, DeepSeek, Kimi, Qwen or GLM.
2. Claude Code, installed and logged in on this Mac.
3. Codex, installed and logged in on this Mac.
4. A local Ollama or LM Studio server.

With Claude Code or Codex no API key is needed: Edict calls the command-line tool as a model, on your own subscription. It runs them without tools of their own, so every file edit and command still goes through Edict's permissions. If none of these is there, add a service in **Settings › Models**: OpenAI Chat Completions, OpenAI Responses or Anthropic Messages, with any compatible endpoint. Keys are encrypted with a key kept in the macOS keychain.

Planning and review need one of these models. Gemini CLI and other ACP agents can only carry out subtasks (**Settings › Advanced › External Agents**).

## Court view (optional)

The pixel-art palace from earlier versions is still there as an optional view of the same tasks. Press ⌘J to switch. Court terms such as edicts and memorials are used only in this view.

![The court view](docs/screenshots/court.png)

## Install

Download `Edict-3.0.0-arm64.dmg` from [Releases](https://github.com/Logosss1/Edict_Court/releases/latest) and drag Edict into Applications ([details](docs/INSTALL_MAC.md)). The app is not signed with a Developer ID or notarized, so on first launch allow it in System Settings → Privacy & Security → "Open Anyway". Apple Silicon only; there is no Intel build yet.

## Upgrading from 2.1.1

- Tasks, model services and permissions you set are kept. Old Full Court tasks still open.
- **Scheduled edicts no longer run.** Their records stay in the data folder, but there is no screen to manage them.
- Removed: scheduled edicts, prompt templates, news, quick tasks, the skills panel, the workflow designer, the court debate, and creating new Full Court tasks.
- Three permission defaults changed; see [docs/SECURITY.md](docs/SECURITY.md).
- 2.1.1 and 3.0.0 use the same data folder (`~/Library/Application Support/Edict/EdictData`). Run one at a time.

The full list is in [RELEASE_NOTES.md](RELEASE_NOTES.md).

## Build from source

```bash
npm install
npm run build            # bundle main / preload / renderer into dist/
npx electron dist        # run
npm test                 # unit and integration tests (mock model)
npm run typecheck
npm run e2e              # end-to-end check of the workbench (after npm run build)
npm run package:mac      # build Edict.app (arm64), sign ad hoc, make the zip and DMG
```

`package:mac` needs the official `electron-v44.4.5-darwin-arm64.zip` in `deps/` (or `ELECTRON_DARWIN_ZIP`). On macOS it signs with `codesign` and builds the DMG with `hdiutil`. See [docs/TESTING.md](docs/TESTING.md) for the other checks.

## Documentation (in Chinese)

[Status and limitations](docs/STATUS.md) · [Architecture](docs/ARCHITECTURE.md) · [Security](docs/SECURITY.md) · [Testing](docs/TESTING.md) · [Install](docs/INSTALL_MAC.md)

## License

MIT. Third-party components are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). EDICT and Yan-Agent are MIT-licensed.
