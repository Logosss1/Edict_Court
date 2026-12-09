# Release Notes

Installers for every version are on the [Releases page](https://github.com/Logosss1/Edict_Court/releases). Builds are Apple Silicon only, not signed with a Developer ID and not notarized.

## 3.0.0

A simpler Edict: one decision per task, models found on first launch, and a workbench in plain words. The pixel court stays as an optional view. Includes the unreleased 2.2.0 work.

**What's new**
- **One decision per task.** Describe it, review the changes, click *Accept & Merge*. Clarifying questions, start confirmations and routine command prompts are off by default; a task stops only for high-risk commands and the final merge.
- **Two ways to work:** *Solo* and *Checked* (plan, review, execute; the default). Each role can use its own model.
- **Models found on first launch:** an API key in your login shell (Anthropic, OpenAI, DeepSeek, Kimi, Qwen, GLM), then a logged-in Claude Code, then Codex, then a local Ollama or LM Studio. *Auto-Detect* on the first screen runs the same search.
- **Claude Code and Codex as models.** A logged-in command-line tool can be a model service, using your own subscription, with no API key. It runs without tools of its own; Edict's tools, permissions and worktrees do the work.
- **Merge conflicts go into the task's worktree,** with your working copy left alone. Fix the markers and merge again.
- **Open in Editor** (Cursor, VS Code, Zed) from the title bar and from each task's worktree.
- **Four screens** (Tasks, History, Audit, Help) and **three settings pages** (Models, Permissions & Runtime, Advanced). Old settings links open the matching new page.
- **Plain words in the workbench,** menus and git messages (`task: …`, `Merge task …`). Court terms are used only in the court view (⌘J).
- From 2.2.0: models that see images on all three protocols, and a smaller installer (about 96 MB).

**Removed**
- Scheduled edicts, prompt templates, news, quick tasks, the skills panel, the workflow designer, the household of attendants, the court debate, and creating new Full Court tasks. Old Full Court tasks still open.

**Upgrading from 2.1.1**
- Tasks, model services and keys, and permissions you set are kept.
- **Scheduled edicts no longer run.** Their records stay in the data folder, with no screen to manage them.
- **Three permission defaults changed** (see [SECURITY.md](docs/SECURITY.md)):
  1. In *Auto-Edit*, a task in its own git worktree runs commands that are not high-risk without asking. High-risk commands still ask; tasks with several lanes are not covered.
  2. *Confirm before write tasks* is off.
  3. *Ask clarifying questions first* is off.
  Turn 2 and 3 back on in Settings › Permissions & Runtime, or choose *Ask Every Time*.
- 2.1.1 and 3.0.0 share one data folder (`~/Library/Application Support/Edict/EdictData`). Run one at a time.
- Planning and review need a model: an API key, a logged-in Claude Code or Codex, or a local Ollama or LM Studio. Gemini CLI and other ACP agents can only carry out subtasks.

**Known issues**
- In *Full Auto*, a subtask given several lanes never shows the comparison card and the task stalls (since 2.2.0). Commands in such tasks are not auto-allowed; the cause is not fixed yet.
- With Claude Code or Codex as the model, every step is a new command-line call: slower than an API and without token-by-token output. Full tasks have been run with Claude Code; Codex has passed the connection test only.

**Install**: download `Edict-3.0.0-arm64.dmg`. Not signed with a Developer ID and not notarized; allow it once in System Settings → Privacy & Security → "Open Anyway".

## 2.1.1

- The planning official asks about the edict in rounds before planning, each question with a recommended answer, and you confirm a summary before work starts. Replaces the Crown Prince's single question.
- Review notes are *must fix* or *suggestion*; only must-fix items send work back. Full Court reviews results once when the requirement check is on.
- Plans stay on the edict's main point; word counts are targets within about 15%.
- Oral orders: send a correction to a running edict.
- Six fixed thinking steps for every model, mapped to each model's own levels.
- Temperature, top-p and penalties per model and per official.
- *See why* window for blocked edicts; one card per model on the Models page.
- Collapsible edict pane (⌘⌥B) and token budgets that can be unlimited.

## 2.1.0

- Web reading and search, with private and loopback addresses refused.
- Officials' shell commands run in a macOS sandbox.
- Plans start with a requirement spec that the Chancellery checks at the end.
- Scheduled edicts with their own folder, mode, model and permissions.
- ACP-compatible coding agents can take a ministry's subtask.
- Several attempts at one subtask, compared and picked on a comparison page.
- Worktree setup: copied files, linked folders, a setup script and per-worktree ports.

## 2.0.3

- A living palace that follows your Mac's clock: morning court, officials in their offices by day, empty halls at night.
- Ten scenes and a palace map; officials carry memorials and come to you when they need a decision.
- The Crown Prince asks a short question when an edict is ambiguous.

## 2.0.1 – 2.0.2

- "New" tags in Settings go away once the page is opened.
- Wording in the app and the documentation tidied.

## 2.0.0

- Execution you stay in charge of: read / write / verify subtasks, approval cards before writes, permission rules you can revoke, and a check of each official's claimed changes.
- One git worktree per edict, with a merge / keep / discard dialog when it closes.
- MCP login with OAuth, resources and prompts; language servers (LSP); editors over ACP.
- A built-in pack of 37 skills.
- New settings center, activity bar, edict board and agent pane.
- SQLite storage with on-demand backups.

## 1.x

- **1.2.x**: collaboration designs you can edit on a flow canvas, with per-role models and thinking levels and a court layout per design; the court redrawn in Tang style with more scenes and things to do; thinking levels detected from the model.
- **1.1.0**: thinking-level slider, readable model errors, HTML preview, and the skills and MCP center.
- **1.0.0**: a new codebase for Apple Silicon. A workbench and a pixel court on one runtime, three collaboration tiers (Solo, Court Lite, Full Court), real-time intervention, a hash-chained audit log, and support for the OpenAI Chat, OpenAI Responses and Anthropic Messages protocols.

## 0.x

0.1.0 – 0.3.2 packaged the upstream EDICT runtime for macOS, Windows and Linux. Their source is at the `v0.3.2` and earlier tags.
