// Real-model check (runbook step 7) with no API key: the logged-in Claude Code CLI is the model service.
// Runs one 单人 and one 制衡 task in a scratch git repo through Edict's runtime, to Done and merged.
// MODEL (default sonnet). Uses your Claude Code subscription; a few cents' worth of usage.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { Runtime } from '../src/main/runtime/runtime';
import { installOrchestrator, submit, decideGate } from '../src/main/runtime/orchestrator';
import { loadSkills } from '../src/main/runtime/extras';
import { worktreeFinish } from '../src/main/runtime/worktrees';
import { findCli } from '../src/main/llm/cli';

class MemorySecrets {
  private m = new Map<string, string>();
  get(k: string) {
    return this.m.get(k) ?? null;
  }
  set(k: string, v: string) {
    this.m.set(k, v);
  }
  delete(k: string) {
    this.m.delete(k);
  }
}

const model = process.env.MODEL ?? 'sonnet';
const claude = findCli('claude');
if (!claude) throw new Error('claude CLI not found');
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'edict-real-'));
const git = (...a: string[]) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
git('init', '-q', '-b', 'main');
git('config', 'user.email', 't@x');
git('config', 'user.name', 't');
fs.writeFileSync(path.join(repo, 'README.md'), '# demo\n');
git('add', '.');
git('commit', '-qm', 'init');

const rt = new Runtime({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'edict-real-data-')), fetchImpl: (u, i) => fetch(u, i), secrets: new MemorySecrets() as never, version: 'real', platform: process.platform, resourcesDir: process.cwd() });
installOrchestrator(rt);
loadSkills(rt);
rt.upsertProvider({ id: 'cc', name: 'Claude Code（已登录）', preset: 'custom', protocol: 'claude-cli', baseUrl: claude, enabled: true, models: [{ id: model, inputPrice: 0, outputPrice: 0, contextWindow: 200000 }] }, '');
rt.setWorkspace(repo);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runTask(tier: 'solo' | 'lite', text: string) {
  const t0 = Date.now();
  const r = (await submit(rt, { text, tier, multiAgent: tier !== 'solo', forceEdict: true })) as { taskId?: string; kind?: string };
  if (!r.taskId) throw new Error(`no task: ${JSON.stringify(r)}`);
  const stops: string[] = [];
  for (;;) {
    const t = rt.tasks.get(r.taskId)!;
    for (const a of rt.approvals.values()) {
      if (a.status !== 'pending' || a.taskId !== t.id || a.kind === 'worktree') continue;
      stops.push(a.kind);
      rt.decideApproval(a.id, true, 'emperor', a.choices?.find((c) => c.approve)?.id);
    }
    if (t.gate?.kind === 'final') {
      stops.push('验收');
      decideGate(rt, t.id, { approve: true });
    } else if (t.gate) {
      stops.push(`gate:${t.gate.kind}`);
      decideGate(rt, t.id, { approve: true });
    }
    if (t.state === 'Done' || t.state === 'Blocked' || t.state === 'Cancelled') break;
    if (Date.now() - t0 > 15 * 60_000) throw new Error('timeout');
    await sleep(500);
  }
  const t = rt.tasks.get(r.taskId)!;
  let merged = t.worktree?.status ?? 'none';
  if (t.state === 'Done' && t.worktree?.status === 'active') merged = (await worktreeFinish(rt, t.id, 'merge')).ok ? 'merged' : 'merge failed';
  const calls = t.usage?.calls ?? 0;
  for (const n of t.nodes.filter((n) => n.status === 'failed')) console.log(`  failed node ${n.label}: ${String((n as any).error ?? (n as any).output ?? '').slice(0, 800)}`);
  console.log(JSON.stringify({ tier, state: t.state, blocked: t.blockedReason, worktree: merged, stops, seconds: Math.round((Date.now() - t0) / 1000), llmCalls: calls, files: [...new Set(t.changes.map((c) => c.path))] }));
  return t.state === 'Done';
}

(async () => {
  console.log(`claude: ${claude} · model ${model} · repo ${repo}`);
  const a = process.env.ONLY === 'lite' ? true : await runTask('solo', '新建 greet.js，导出函数 greet(name)，返回 "hello, " + name；再写 greet.test.js 用 node:assert 测它，并用 node greet.test.js 跑一遍确认通过。');
  const b = await runTask('lite', '新建 add.js，导出函数 add(a, b) 返回两数之和；写 add.test.js 用 node:assert 测三种情况，并运行确认通过。');
  console.log('main checkout now:', fs.readdirSync(repo).filter((f) => f !== '.git').join(', '));
  console.log(git('log', '--oneline', '-6'));
  rt.dispose();
  process.exit(a && b ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
