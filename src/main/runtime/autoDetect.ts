// 零配置: when no model service is set up yet, find one on this Mac by itself —
// API keys in the user's shell environment, then a local Ollama / LM Studio — so the first task can start
// without opening settings. Only adds services; never changes or removes one the user set up.
import { execFile } from 'node:child_process';
import { PROVIDER_PRESETS } from '../llm/presets';
import type { ProviderConfig } from '../../shared/types';
import type { FetchLike } from '../llm/types';
import { findCli } from '../llm/cli';

interface Source {
  preset: string;
  envKeys: string[];
  /** model ids to put first (the first one becomes the default strong model) */
  prefer?: RegExp;
  /** model ids to leave out (embeddings, audio, images …) */
  skip?: RegExp;
}

const NOT_CHAT = /embed|whisper|tts|dall-e|image|audio|moderation|realtime|transcribe|rerank|search/i;

export const KEY_SOURCES: Source[] = [
  { preset: 'anthropic', envKeys: ['ANTHROPIC_API_KEY'], prefer: /opus|sonnet/i },
  { preset: 'openai-responses', envKeys: ['OPENAI_API_KEY'], prefer: /^gpt-5|^gpt-4\.1|^o\d/i },
  { preset: 'deepseek', envKeys: ['DEEPSEEK_API_KEY'], prefer: /chat|reasoner/i },
  { preset: 'kimi', envKeys: ['MOONSHOT_API_KEY', 'KIMI_API_KEY'], prefer: /k2|kimi/i },
  { preset: 'qwen', envKeys: ['DASHSCOPE_API_KEY'], prefer: /qwen3|max|plus/i },
  { preset: 'glm', envKeys: ['ZHIPUAI_API_KEY', 'ZHIPU_API_KEY', 'GLM_API_KEY'], prefer: /glm-4\.\d|glm-5/i },
];

const OLLAMA_URLS = ['http://127.0.0.1:11434/v1', 'http://127.0.0.1:1234/v1'];

/** How many models to keep from a long list (the model picker stays short). */
const KEEP = 6;

export function pickModels(ids: string[], prefer?: RegExp): string[] {
  const chat = ids.filter((id) => !NOT_CHAT.test(id));
  const first = prefer ? chat.filter((id) => prefer.test(id)) : [];
  const rest = chat.filter((id) => !first.includes(id));
  return [...first.sort().reverse(), ...rest].slice(0, KEEP);
}

/**
 * Apps opened from the Dock don't get the variables exported in ~/.zshrc; ask the login shell once.
 * Any failure → just this process's own environment.
 */
export function loginShellEnv(timeoutMs = 3000): Promise<Record<string, string | undefined>> {
  const shell = process.env.SHELL || '/bin/zsh';
  return new Promise((resolve) => {
    execFile(shell, ['-ilc', 'env'], { timeout: timeoutMs, maxBuffer: 1 << 20 }, (err, stdout) => {
      const env: Record<string, string | undefined> = { ...process.env };
      if (!err) {
        for (const line of stdout.split('\n')) {
          const i = line.indexOf('=');
          if (i > 0) env[line.slice(0, i)] = line.slice(i + 1);
        }
      }
      resolve(env);
    });
  });
}

/** What the runtime has to offer here (kept narrow so tests can pass a fake). */
export interface DetectHost {
  providers: ProviderConfig[];
  upsertProvider(cfg: Omit<ProviderConfig, 'hasKey'> & { hasKey?: boolean }, apiKey?: string | null): ProviderConfig;
  deleteProvider(id: string): void;
  fetchModels(id: string): Promise<string[]>;
}

export interface DetectResult {
  added: { name: string; models: string[] }[];
  /** services that had a key but couldn't list their models (wrong key, no network …) */
  failed: string[];
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

export async function autoDetectProviders(host: DetectHost, env: Record<string, string | undefined>, fetchImpl: FetchLike, opts: { force?: boolean; timeoutMs?: number; findCli?: (name: 'claude' | 'codex', envPath?: string) => string | null } = {}): Promise<DetectResult> {
  const result: DetectResult = { added: [], failed: [] };
  if (host.providers.length && !opts.force) return result;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const have = new Set(host.providers.map((p) => p.baseUrl.replace(/\/+$/, '')));

  const tryAdd = async (presetId: string, key: string | null, baseUrl?: string, prefer?: RegExp) => {
    const preset = PROVIDER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const url = (baseUrl ?? preset.baseUrl).replace(/\/+$/, '');
    if (have.has(url)) return;
    const name = `${preset.name}（自动发现）`;
    const cfg = host.upsertProvider({ id: '', name, preset: preset.id, protocol: preset.protocol, baseUrl: url, models: [], replayReasoning: preset.replayReasoning, enabled: true }, key);
    try {
      const ids = pickModels(await withTimeout(host.fetchModels(cfg.id), timeoutMs), prefer);
      if (!ids.length) throw new Error('no models');
      host.upsertProvider({ ...cfg, models: ids.map((id) => ({ id, inputPrice: 0, outputPrice: 0, contextWindow: 128000 })) });
      have.add(url);
      result.added.push({ name, models: ids });
    } catch {
      host.deleteProvider(cfg.id);
      if (key) result.failed.push(preset.name);
    }
  };

  for (const s of KEY_SOURCES) {
    const key = s.envKeys.map((k) => env[k]?.trim()).find(Boolean);
    if (key) await tryAdd(s.preset, key, undefined, s.prefer);
  }
  // no API key: the Claude Code / Codex you are logged in to (no key needed; your subscription is used)
  if (!result.added.length && env.EDICT_DETECT_CLI !== '0') {
    const find = opts.findCli ?? findCli;
    const cc = find('claude', env.PATH);
    if (cc) await tryAdd('claude-cli', null, cc, /sonnet/);
    const cx = find('codex', env.PATH);
    if (cx) await tryAdd('codex-cli', null, cx);
  }
  if (!result.added.length) {
    for (const url of OLLAMA_URLS) {
      const up = await withTimeout(fetchImpl(`${url}/models`, { method: 'GET' }), 800).then((r) => r.ok, () => false);
      if (up) await tryAdd('ollama', null, url);
    }
  }
  return result;
}
