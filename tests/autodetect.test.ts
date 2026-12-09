// 零配置: model services found on their own (env keys, local Ollama) — only when none is set up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { autoDetectProviders, pickModels, type DetectHost } from '../src/main/runtime/autoDetect';
import type { ProviderConfig } from '../src/shared/types';

function fakeHost(models: Record<string, string[] | Error>): DetectHost & { keys: Record<string, string> } {
  let n = 0;
  const host = {
    providers: [] as ProviderConfig[],
    keys: {} as Record<string, string>,
    upsertProvider(cfg: Omit<ProviderConfig, 'hasKey'>, apiKey?: string | null) {
      const id = cfg.id || `pv${++n}`;
      if (apiKey) host.keys[id] = apiKey;
      const clean = { ...cfg, id, hasKey: !!host.keys[id] } as ProviderConfig;
      const i = host.providers.findIndex((p) => p.id === id);
      if (i >= 0) host.providers[i] = clean;
      else host.providers.push(clean);
      return clean;
    },
    deleteProvider(id: string) {
      host.providers = host.providers.filter((p) => p.id !== id);
    },
    async fetchModels(id: string) {
      const p = host.providers.find((x) => x.id === id)!;
      const r = models[p.baseUrl];
      if (r instanceof Error) throw r;
      return r ?? [];
    },
  };
  return host;
}
const noOllama = async () => ({ ok: false }) as Response;

test('pickModels: chat models only, preferred first, at most six', () => {
  const ids = ['text-embedding-3-small', 'gpt-4o-mini', 'gpt-5', 'whisper-1', 'gpt-5-mini', 'o3', 'a', 'b', 'c', 'd'];
  const out = pickModels(ids, /^gpt-5|^o\d/);
  assert.equal(out.length, 6);
  assert.ok(!out.some((m) => /embed|whisper/.test(m)));
  assert.deepEqual(out.slice(0, 3).sort(), ['gpt-5', 'gpt-5-mini', 'o3']);
});

test('an env key becomes a ready service with its models; the key is stored, not put in the config', async () => {
  const host = fakeHost({ 'https://api.anthropic.com': ['claude-haiku-x', 'claude-opus-x', 'claude-sonnet-x'] });
  const r = await autoDetectProviders(host, { ANTHROPIC_API_KEY: 'sk-test' }, noOllama, { findCli: () => null });
  assert.equal(r.added.length, 1);
  assert.equal(host.providers.length, 1);
  const p = host.providers[0];
  assert.equal(p.protocol, 'anthropic-messages');
  assert.ok(/opus|sonnet/.test(p.models[0].id), 'a strong model comes first');
  assert.equal(host.keys[p.id], 'sk-test');
  assert.ok(!JSON.stringify(p).includes('sk-test'));
});

test('a key that cannot list models leaves nothing behind and is reported', async () => {
  const host = fakeHost({ 'https://api.deepseek.com': new Error('401') });
  const r = await autoDetectProviders(host, { DEEPSEEK_API_KEY: 'bad' }, noOllama, { findCli: () => null });
  assert.equal(host.providers.length, 0);
  assert.deepEqual(r.failed, ['DeepSeek']);
});

test('no keys: a running local Ollama is used', async () => {
  const host = fakeHost({ 'http://127.0.0.1:11434/v1': ['qwen3:8b'] });
  const fetchImpl = async (url: string) => ({ ok: url.startsWith('http://127.0.0.1:11434') }) as Response;
  const r = await autoDetectProviders(host, {}, fetchImpl as never, { findCli: () => null });
  assert.equal(r.added.length, 1);
  assert.equal(host.providers[0].models[0].id, 'qwen3:8b');
});

test('a service the user already set up is never touched unless asked', async () => {
  const host = fakeHost({ 'https://api.anthropic.com': ['claude-opus-x'] });
  host.upsertProvider({ id: 'mine', name: 'mine', preset: 'custom', protocol: 'openai-chat', baseUrl: 'http://x', models: [], enabled: true });
  const r = await autoDetectProviders(host, { ANTHROPIC_API_KEY: 'k' }, noOllama);
  assert.equal(r.added.length, 0);
  assert.equal(host.providers.length, 1);
  const forced = await autoDetectProviders(host, { ANTHROPIC_API_KEY: 'k' }, noOllama, { force: true });
  assert.equal(forced.added.length, 1);
  assert.equal(host.providers.length, 2);
});

test('no keys: the logged-in Claude Code CLI comes before a local Ollama, Codex next to it', async () => {
  const host = fakeHost({ '/opt/x/claude': ['sonnet', 'opus', 'haiku'], '/opt/x/codex': ['default'] });
  const ollama = async () => ({ ok: true }) as Response;
  const r = await autoDetectProviders(host, {}, ollama as never, { findCli: (n) => `/opt/x/${n}` });
  assert.deepEqual(host.providers.map((p) => p.protocol), ['claude-cli', 'codex-cli']);
  assert.equal(host.providers[0].models[0].id, 'sonnet', 'sonnet first');
  assert.equal(r.added.length, 2);
  assert.ok(!host.providers.some((p) => p.preset === 'ollama'), 'Ollama only when nothing else was found');
});

test('EDICT_DETECT_CLI=0 leaves the CLIs out', async () => {
  const host = fakeHost({ '/opt/x/claude': ['sonnet'] });
  const r = await autoDetectProviders(host, { EDICT_DETECT_CLI: '0' }, noOllama, { findCli: (n) => `/opt/x/${n}` });
  assert.equal(r.added.length, 0);
});
