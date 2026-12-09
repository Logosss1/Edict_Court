// 零 Key (3.0): use the Claude Code / Codex command line you are already logged in to as the model.
// The CLI only answers; it gets no tools of its own. Edict describes its tools in the prompt and reads tool calls
// back from a JSON block, so file edits, commands, permissions and worktrees stay Edict's — exactly as with an API.
// ProviderConfig.baseUrl holds the executable's path for these two protocols.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { LlmMessage, LlmRequest, LlmResult, ProviderRuntime, ToolCall, ToolSpec } from './types';

export type CliProtocol = 'claude-cli' | 'codex-cli';
export const isCliProtocol = (p: string): p is CliProtocol => p === 'claude-cli' || p === 'codex-cli';

/** Model names each CLI takes (`default` = whatever the CLI is set to). */
export const CLI_MODELS: Record<CliProtocol, string[]> = {
  'claude-cli': ['sonnet', 'opus', 'haiku'],
  'codex-cli': ['default'],
};

export function toolInstructions(tools: ToolSpec[]): string {
  if (!tools.length) return '';
  const list = tools.map((t) => `- ${t.name}: ${t.description}\n  参数（JSON Schema）：${JSON.stringify(t.parameters)}`).join('\n');
  return [
    '【可用工具】你不能自己读写文件或执行命令，要做这些事必须调用下面的工具，由系统执行后把结果交给你。',
    list,
    '【调用方式】需要调用工具时，整条回复只写一个代码块，不写别的：',
    '```tool_calls',
    '{"tool_calls": [{"name": "工具名", "arguments": {参数}}]}',
    '```',
    '互不依赖的调用可以放在同一个数组里一起发。拿到结果后再决定下一步。不需要工具时，直接给出最终回答，不要写这个代码块。',
  ].join('\n');
}

/** The whole conversation as one prompt (each call is fresh; the CLI keeps no session). */
export function transcript(messages: LlmMessage[]): string {
  return messages
    .map((m) => {
      if (m.role === 'user') return `【用户】\n${m.content}`;
      if (m.role === 'tool') return `【工具结果 ${m.toolName ?? ''}#${m.toolCallId ?? ''}】\n${m.content}`;
      const calls = m.toolCalls?.length ? `\n\`\`\`tool_calls\n${JSON.stringify({ tool_calls: m.toolCalls.map((c) => ({ id: c.id, name: c.name, arguments: c.args })) })}\n\`\`\`` : '';
      return `【你之前的回复】\n${m.content}${calls}`;
    })
    .join('\n\n');
}

let seq = 0;
/** Tool calls in a reply (a ```tool_calls block, or a bare {"tool_calls": [...]} object); the rest is text. */
export function parseToolCalls(text: string, tools: ToolSpec[]): { text: string; calls: ToolCall[] } {
  if (!tools.length) return { text, calls: [] };
  const names = new Set(tools.map((t) => t.name));
  const fence = /```(?:tool_calls|json)?\s*(\{[\s\S]*?"tool_calls"[\s\S]*?\})\s*```/m.exec(text);
  const raw = fence?.[1] ?? (/^\s*(\{\s*"tool_calls"[\s\S]*\})\s*$/.exec(text)?.[1] ?? null);
  if (!raw) return { text, calls: [] };
  try {
    const j = JSON.parse(raw) as { tool_calls?: { name?: string; arguments?: unknown; args?: unknown }[] };
    const calls = (j.tool_calls ?? [])
      .filter((c) => typeof c.name === 'string' && names.has(c.name))
      .map((c) => {
        const args = (c.arguments ?? c.args ?? {}) as Record<string, unknown>;
        return { id: `cli_${Date.now().toString(36)}_${++seq}`, name: c.name as string, args, rawArgs: JSON.stringify(args) };
      });
    return { text: fence ? text.replace(fence[0], '').trim() : '', calls };
  } catch {
    return { text, calls: [] };
  }
}

interface RunOut {
  stdout: string;
  stderr: string;
  code: number | null;
}
function run(bin: string, args: string[], input: string, signal?: AbortSignal, timeoutMs = 10 * 60_000): Promise<RunOut> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: os.tmpdir(), env: { ...process.env, PATH: cliPath() }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const kill = () => child.kill('SIGTERM');
    const timer = setTimeout(kill, timeoutMs);
    signal?.addEventListener('abort', kill, { once: true });
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', kill);
      if (signal?.aborted) return reject(Object.assign(new Error('已取消'), { name: 'AbortError' }));
      resolve({ stdout, stderr, code });
    });
    child.stdin.end(input);
  });
}

/** Dock-launched apps get a short PATH; the CLIs often live in Homebrew / npm folders. */
export function cliPath(): string {
  const extra = ['/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.local/bin'), path.join(os.homedir(), '.npm-global/bin')];
  return [...new Set([...(process.env.PATH ?? '').split(':').filter(Boolean), ...extra])].join(':');
}

/** Where a CLI is installed (null = not found). */
export function findCli(name: 'claude' | 'codex', envPath?: string): string | null {
  for (const dir of [...(envPath ?? '').split(':'), ...cliPath().split(':')]) {
    if (!dir) continue;
    const p = path.join(dir, name);
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {
      /* next */
    }
  }
  return null;
}

export async function streamCli(p: ProviderRuntime, model: string, req: LlmRequest): Promise<LlmResult> {
  const protocol = p.config.protocol as CliProtocol;
  const bin = p.config.baseUrl.trim() || (protocol === 'claude-cli' ? 'claude' : 'codex');
  const tools = req.tools ?? [];
  const system = [req.system, toolInstructions(tools)].filter(Boolean).join('\n\n');
  const prompt = transcript(req.messages);
  let text = '';
  const usage = { input: 0, output: 0, cached: 0 };
  let usageReported = false;
  if (protocol === 'claude-cli') {
    // no built-in tools, no MCP servers, no user hooks / plugins / skills: Claude Code only answers
    const args = ['-p', '--output-format', 'json', '--max-turns', '1', '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--setting-sources', 'project', '--disable-slash-commands', '--system-prompt', system];
    if (model && model !== 'default') args.push('--model', model);
    const r = await run(bin, args, prompt, req.signal);
    let j: any = null;
    try {
      j = JSON.parse(r.stdout);
    } catch {
      /* not json */
    }
    if (!j || j.is_error) throw new Error(`Claude Code 没有正常回答（${j?.subtype ?? `退出码 ${r.code}`}）：${String(j?.result ?? (r.stderr || r.stdout)).slice(0, 400) || '无输出'}`);
    text = String(j.result ?? '');
    if (j.usage) {
      usage.input = (j.usage.input_tokens ?? 0) + (j.usage.cache_read_input_tokens ?? 0) + (j.usage.cache_creation_input_tokens ?? 0);
      usage.output = j.usage.output_tokens ?? 0;
      usage.cached = j.usage.cache_read_input_tokens ?? 0;
      usageReported = true;
    }
  } else {
    const out = path.join(os.tmpdir(), `edict-codex-${process.pid}-${Date.now()}-${++seq}.txt`);
    const args = ['exec', '--skip-git-repo-check', '-s', 'read-only', '--output-last-message', out];
    if (model && model !== 'default') args.push('-m', model);
    args.push('-');
    const r = await run(bin, args, `${system}\n\n${prompt}`, req.signal);
    try {
      text = fs.readFileSync(out, 'utf8');
    } catch {
      throw new Error(`Codex 没有正常回答${r.code ? `（退出码 ${r.code}）` : ''}：${(r.stderr || r.stdout).slice(-400) || '无输出'}`);
    } finally {
      fs.rmSync(out, { force: true });
    }
  }
  const parsed = parseToolCalls(text, tools);
  if (parsed.text) req.onDelta?.('text', parsed.text);
  return { text: parsed.text, reasoning: '', toolCalls: parsed.calls, usage, usageReported, stopReason: parsed.calls.length ? 'tool_use' : 'end_turn' };
}
