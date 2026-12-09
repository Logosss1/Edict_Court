// slim Phase 1 复测 (Codex #105): each check leaves something you can look at — MOCK LLM + real git (integration).
// 1. a model service you already set up keeps working; auto-detect leaves it alone
// 2. 制衡: planning, review and execution really call the models set for each role
// 3. two edicts open at once: merging / discarding one leaves the other's branch, uncommitted work and state alone
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startMockLlm } from './mockLlm';
import { makeRuntime, tmpDir, waitFor } from './helpers';
import { submit, decideGate } from '../src/main/runtime/orchestrator';
import { worktreeFinish } from '../src/main/runtime/worktrees';
import { autoDetectProviders } from '../src/main/runtime/autoDetect';
import { MINISTRIES } from '../src/shared/court';
import type { Task } from '../src/shared/types';

type Rt = ReturnType<typeof makeRuntime>;
const gitc = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function makeRepo() {
  const dir = tmpDir('edict-slim-repo-');
  fs.writeFileSync(path.join(dir, 'README.md'), '# demo\n');
  gitc(dir, 'init', '-q', '-b', 'main');
  gitc(dir, 'config', 'user.name', 'Test');
  gitc(dir, 'config', 'user.email', 'test@example.com');
  gitc(dir, 'config', 'commit.gpgsign', 'false');
  gitc(dir, 'add', '-A');
  gitc(dir, 'commit', '-q', '-m', 'init');
  return dir;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Say yes to the write-task / action cards on the way (the test runtime keeps 2.2.0's cards on). */
const approveWork = (rt: Rt, t: Task) => {
  for (const a of rt.approvals.values()) {
    if (a.status !== 'pending' || a.taskId !== t.id) continue;
    if (a.kind === 'write_task') rt.decideApproval(a.id, true, 'emperor', 'write');
    else if (a.kind === 'action') rt.decideApproval(a.id, true, 'emperor', 'once');
  }
};
async function toFinalGate(rt: Rt, text: string): Promise<Task> {
  const r = (await submit(rt, { text, tier: 'lite', multiAgent: true, forceEdict: true })) as { taskId: string };
  const t = rt.tasks.get(r.taskId)!;
  await waitFor(() => {
    approveWork(rt, t);
    return t.gate?.kind === 'final' || t.state === 'Blocked';
  }, 60000, `final gate: ${text}`);
  assert.equal(t.state, 'PendingConfirm', t.blockedReason);
  return t;
}
async function finish(rt: Rt, mock: { close: () => Promise<void> }) {
  for (const t of rt.tasks.values()) rt.cancel(t.id, 'test over');
  for (const a of rt.approvals.values()) if (a.status === 'pending') rt.decideApproval(a.id, false, 'system');
  await sleep(300);
  rt.dispose();
  await mock.close();
}

test('复测 1: a service you set up keeps working; auto-detect does not touch it', async () => {
  const mock = await startMockLlm({ delayMs: 2 });
  const rt = makeRuntime(mock.url);
  const before = JSON.stringify(rt.providers);
  const r = await autoDetectProviders(rt, { ANTHROPIC_API_KEY: 'sk-other' }, (async () => ({ ok: false })) as never);
  assert.equal(r.added.length, 0);
  assert.equal(JSON.stringify(rt.providers), before, 'the service list is unchanged');
  const ping = await rt.testProvider('mock', 'mock-strong');
  assert.ok((ping as { ok: boolean }).ok, `测试连接 still works: ${JSON.stringify(ping)}`);
  await finish(rt, mock);
});

test('复测 2: 制衡 calls the model set for planning, review and execution', async () => {
  const mock = await startMockLlm({ delayMs: 2 });
  const rt = makeRuntime(mock.url);
  const p = rt.providers.find((x) => x.id === 'mock')!;
  rt.upsertProvider({ ...p, models: [...p.models, { id: 'mock-review', inputPrice: 0, outputPrice: 0, contextWindow: 128000 }] });
  rt.setAgentModel('zhongshu', { providerId: 'mock', model: 'mock-strong' });
  rt.setAgentModel('menxia', { providerId: 'mock', model: 'mock-review' });
  for (const m of MINISTRIES) rt.setAgentModel(m, { providerId: 'mock', model: 'mock-economy' });
  rt.setWorkspace(makeRepo());
  await toFinalGate(rt, '写一个 greet 函数并测试');
  const by = (who: string) => new Set(mock.calls.filter((c) => c.system.includes(`你是${who}`)).map((c) => c.model));
  const plan = by('中书省');
  const review = by('门下省');
  const exec = new Set(mock.calls.filter((c) => MINISTRIES.some((m) => c.system.includes(`你是${{ hubu: '户部', libu: '礼部', bingbu: '兵部', xingbu: '刑部', gongbu: '工部', libu_hr: '吏部' }[m]}`))).map((c) => c.model));
  console.log(`  model log — 规划: ${[...plan]} · 审查: ${[...review]} · 执行: ${[...exec]}`);
  assert.deepEqual([...plan], ['mock-strong']);
  assert.deepEqual([...review], ['mock-review']);
  assert.ok(exec.size > 0 && [...exec].every((m) => m === 'mock-economy'), `execution models: ${[...exec]}`);
  await finish(rt, mock);
});

test('复测 3: two edicts at once — merging one and discarding the other do not disturb each other', async () => {
  const mock = await startMockLlm({ delayMs: 2 });
  const rt = makeRuntime(mock.url);
  const repo = makeRepo();
  rt.setWorkspace(repo);
  const a = await toFinalGate(rt, '写一个 greet 函数并测试');
  const b = await toFinalGate(rt, '写一个 add 函数并测试');
  const wa = a.worktree!;
  const wb = b.worktree!;
  assert.ok(wa.status === 'active' && wb.status === 'active' && wa.path !== wb.path && wa.branch !== wb.branch);
  // something only in B's worktree, not committed
  fs.writeFileSync(path.join(wb.path, 'scratch.txt'), 'B 的未提交改动\n');
  // 验收并合并 A
  decideGate(rt, a.id, { approve: true });
  await waitFor(() => a.state === 'Done', 15000, 'A done');
  const m = await worktreeFinish(rt, a.id, 'merge');
  assert.ok(m.ok, m.message);
  const log = gitc(repo, 'log', '--oneline', '-3');
  console.log(`  after merging A — main log:\n    ${log.split('\n').join('\n    ')}`);
  assert.equal(a.worktree!.status, 'merged');
  // B is untouched
  assert.equal(b.state, 'PendingConfirm', 'B still waits for you');
  assert.equal(b.worktree!.status, 'active');
  assert.ok(fs.existsSync(path.join(wb.path, 'scratch.txt')), "B's uncommitted file is still there");
  assert.ok(gitc(repo, 'branch', '--format=%(refname:short)').split('\n').includes(wb.branch), "B's branch is still there");
  assert.ok(!fs.existsSync(path.join(repo, 'scratch.txt')), "B's work did not leak into main");
  // now discard B: A's merged work stays in main
  const filesFromA = fs.readdirSync(repo).filter((f) => f !== '.git');
  decideGate(rt, b.id, { approve: true });
  await waitFor(() => b.state === 'Done', 15000, 'B done');
  const d = await worktreeFinish(rt, b.id, 'discard');
  assert.ok(d.ok, d.message);
  assert.ok(!fs.existsSync(wb.path), "B's worktree is gone");
  assert.ok(!gitc(repo, 'branch', '--format=%(refname:short)').split('\n').includes(wb.branch), "B's branch is gone");
  assert.deepEqual(fs.readdirSync(repo).filter((f) => f !== '.git'), filesFromA, "A's merged files are still in main");
  console.log(`  main after discarding B: ${filesFromA.join(', ')}`);
  await finish(rt, mock);
});

test('Phase 2: a merge conflict goes into the worktree; fixed there, the next 合并 lands it', async () => {
  const mock = await startMockLlm({ delayMs: 2 });
  const rt = makeRuntime(mock.url);
  const repo = makeRepo();
  rt.setWorkspace(repo);
  const t = await toFinalGate(rt, '写一个 greet 函数并测试');
  const w = t.worktree!;
  // meanwhile someone commits a different greet.js on main
  fs.writeFileSync(path.join(repo, 'greet.js'), 'module.exports = () => "main version";\n');
  gitc(repo, 'add', '-A');
  gitc(repo, 'commit', '-q', '-m', 'main greet');
  const mainHead = gitc(repo, 'rev-parse', 'HEAD');
  decideGate(rt, t.id, { approve: true });
  await waitFor(() => t.state === 'Done', 15000, 'done');
  const r1 = await worktreeFinish(rt, t.id, 'merge');
  console.log(`  first 合并: ${r1.message}`);
  assert.equal(r1.ok, false);
  assert.equal(gitc(repo, 'rev-parse', 'HEAD'), mainHead, 'main did not move');
  assert.equal(t.worktree!.status, 'active', 'the worktree is kept');
  assert.ok(t.worktree!.conflicts?.includes('greet.js'));
  assert.match(fs.readFileSync(path.join(w.path, 'greet.js'), 'utf8'), /^<{7} /m, 'the conflict markers are in the worktree file');
  // merging again before fixing it is refused
  const r2 = await worktreeFinish(rt, t.id, 'merge');
  assert.equal(r2.ok, false);
  assert.match(r2.message, /还有冲突没解决：greet\.js/);
  // fixed in the editor
  fs.writeFileSync(path.join(w.path, 'greet.js'), 'module.exports = (n) => `hello ${n}`; // resolved\n');
  const r3 = await worktreeFinish(rt, t.id, 'merge');
  assert.ok(r3.ok, r3.message);
  assert.equal(t.worktree!.status, 'merged');
  assert.match(fs.readFileSync(path.join(repo, 'greet.js'), 'utf8'), /resolved/);
  assert.equal(gitc(repo, 'status', '--porcelain'), '', 'main is clean after the merge');
  await finish(rt, mock);
});
