// 预算不限 (0 = 不限, 「不限预算，跑完为止」 on the budget gate) and 办完关模型 (a local service's model processes
// are ended once the edicts using it are done and nothing else is working). Mock LLM; process ending is recorded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startMockLlm } from './mockLlm';
import { makeRuntime, tmpDir, waitFor, stateOf } from './helpers';
import { submit, decideGate, resumeAll } from '../src/main/runtime/orchestrator';
import { cleanStopWhenDone, isLoopbackUrl, stopsWhenDone } from '../src/shared/localModel';
import { literalPattern } from '../src/main/runtime/modelStop';
import type { Runtime } from '../src/main/runtime/runtime';
import type { Task } from '../src/shared/types';

const EDICT = '写一个 greet 函数并测试';

/** The mock provider (127.0.0.1) with 办完关模型 on; process ending and the stop delay are faked. */
function withStop(rt: Runtime, processes = ['llama-server', 'mlx_vlm server'], delayMs = 0) {
  const p = rt.providers.find((x) => x.id === 'mock')!;
  rt.upsertProvider({ ...p, stopWhenDone: { enabled: true, processes } });
  const stopped: string[][] = [];
  rt.opts.modelStopDelayMs = delayMs;
  rt.opts.stopProcesses = async (t) => {
    stopped.push(t);
  };
  return stopped;
}

const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

test('budget 0 = 不限: the edict gets no token cap and runs to the end without a budget gate', async () => {
  const mock = await startMockLlm();
  const rt = makeRuntime(mock.url);
  rt.updateSettings({ budgets: { solo: 0, lite: 0, full: 0 }, finalGate: true });
  rt.setWorkspace(tmpDir('edict-ws-'));
  const r = (await submit(rt, { text: EDICT, tier: 'lite', multiAgent: true })) as { taskId: string };
  await waitFor(() => rt.tasks.get(r.taskId)!.gate?.kind === 'final' || stateOf(rt, r.taskId) === 'Blocked', 20000, 'final gate');
  const t = rt.tasks.get(r.taskId)!;
  assert.equal(t.budget.maxTokens, 0);
  assert.ok(t.usage.inputTokens + t.usage.outputTokens > 600, 'used more than the small budget the other test trips on');
  const audit = fs.readFileSync(path.join(rt.opts.dataDir, 'audit.jsonl'), 'utf8');
  assert.ok(!audit.includes('"kind":"budget"'), 'no budget gate was opened');
  rt.dispose();
  await mock.close();
});

test('「不限预算，跑完为止」 lifts the token and cost caps of that edict and it runs on to the end', async () => {
  const mock = await startMockLlm();
  const rt = makeRuntime(mock.url);
  rt.updateSettings({ budgets: { solo: 300, lite: 600, full: 1000 }, maxCostUsd: 0.5, finalGate: true });
  rt.setWorkspace(tmpDir('edict-ws-'));
  const r = (await submit(rt, { text: EDICT, tier: 'lite', multiAgent: true })) as { taskId: string };
  await waitFor(() => rt.tasks.get(r.taskId)!.gate?.kind === 'budget', 20000, 'budget gate');
  decideGate(rt, r.taskId, { approve: true, unlimited: true });
  const t = rt.tasks.get(r.taskId)!;
  assert.deepEqual([t.budget.maxTokens, t.budget.maxCostUsd], [0, 0]);
  assert.equal(t.gate, undefined);
  await waitFor(() => t.gate?.kind === 'final' || t.state === 'Blocked', 20000, 'final gate');
  assert.equal(t.gate?.kind, 'final', t.blockedReason);
  assert.ok(rt.activities(r.taskId).some((a) => a.content.includes('跑完为止')));
  // the setting is untouched: the next edict gets the tier budget again
  assert.equal(rt.settings.budgets.lite, 600);
  // plain 「追加预算，继续」 still raises by half
  const r2 = (await submit(rt, { text: EDICT, tier: 'lite', multiAgent: true })) as { taskId: string };
  await waitFor(() => rt.tasks.get(r2.taskId)!.gate?.kind === 'budget', 20000, 'budget gate 2');
  decideGate(rt, r2.taskId, { approve: true });
  assert.ok(rt.tasks.get(r2.taskId)!.budget.maxTokens >= 900);
  rt.cancel(r2.taskId);
  rt.dispose();
  await mock.close();
});

test('a budget gate approved after Edict restarted starts the edict again (nothing was waiting at it)', async () => {
  const mock = await startMockLlm();
  const dataDir = tmpDir('edict-data-');
  const rt = makeRuntime(mock.url, 'openai-chat', dataDir);
  rt.updateSettings({ budgets: { solo: 300, lite: 600, full: 1000 }, finalGate: true });
  rt.setWorkspace(tmpDir('edict-ws-'));
  const r = (await submit(rt, { text: EDICT, tier: 'lite', multiAgent: true })) as { taskId: string };
  await waitFor(() => rt.tasks.get(r.taskId)!.gate?.kind === 'budget', 20000, 'budget gate');
  rt.flushAll();
  for (const c of rt.controllers.values()) c.abort();
  const rt2 = makeRuntime(mock.url, 'openai-chat', dataDir);
  rt.dispose();
  resumeAll(rt2);
  const t = rt2.tasks.get(r.taskId)!;
  assert.equal(t.gate?.kind, 'budget', `still at the gate after the restart (${t.state} ${t.blockedReason ?? ''})`);
  assert.notEqual(t.state, 'Blocked');
  const callsBefore = mock.calls.length;
  await tick(200);
  assert.equal(mock.calls.length, callsBefore, 'nothing runs while the gate is open');
  decideGate(rt2, r.taskId, { approve: true, unlimited: true });
  await waitFor(() => t.gate?.kind === 'final' || t.state === 'Blocked', 20000, 'final gate after the restart');
  assert.equal(t.gate?.kind, 'final', t.blockedReason);
  rt2.dispose();
  await mock.close();
});

test('stopWhenDone: cleaned on save, only for loopback services', () => {
  assert.deepEqual(cleanStopWhenDone({ enabled: true, processes: [' llama-server ', 'llama-server', 'ab', '', 'mlx_vlm server', 7] }), { enabled: true, processes: ['llama-server', 'mlx_vlm server'] });
  assert.equal(cleanStopWhenDone({ enabled: false, processes: [] }), undefined);
  assert.equal(cleanStopWhenDone(null), undefined);
  assert.equal(cleanStopWhenDone({ enabled: true, processes: Array.from({ length: 12 }, (_, i) => `proc-${i}`) })!.processes.length, 8);
  for (const u of ['http://127.0.0.1:8090/v1', 'http://localhost:11434/v1', 'http://[::1]:8080/v1']) assert.ok(isLoopbackUrl(u), u);
  for (const u of ['https://api.example.com/v1', 'http://192.168.1.5:8090/v1', 'not a url']) assert.ok(!isLoopbackUrl(u), u);
  assert.equal(literalPattern('mlx_vlm server'), 'mlx_vlm server');
  assert.equal(literalPattern('a.b*(c)'), 'a\\.b\\*\\(c\\)');

  const rt = makeRuntime('http://127.0.0.1:9/v1');
  const p = rt.providers.find((x) => x.id === 'mock')!;
  rt.upsertProvider({ ...p, stopWhenDone: { enabled: true, processes: ['llama-server', 'x'] } });
  const saved = rt.providers.find((x) => x.id === 'mock')!;
  assert.deepEqual(saved.stopWhenDone, { enabled: true, processes: ['llama-server'] });
  assert.ok(stopsWhenDone(saved));
  assert.ok(!stopsWhenDone({ ...saved, baseUrl: 'https://api.example.com/v1' }), 'not for a remote service');
  assert.ok(!stopsWhenDone({ ...saved, stopWhenDone: { enabled: false, processes: ['llama-server'] } }));
  assert.ok(!stopsWhenDone({ ...saved, enabled: false }));
  rt.upsertProvider({ ...saved, stopWhenDone: undefined });
  assert.equal(rt.providers.find((x) => x.id === 'mock')!.stopWhenDone, undefined, 'switched off and emptied → gone');
  rt.dispose();
});

test('办完关模型: the local model is stopped once the edict is done, not while it waits on the emperor', async () => {
  const mock = await startMockLlm();
  const rt = makeRuntime(mock.url);
  rt.updateSettings({ finalGate: true });
  rt.setWorkspace(tmpDir('edict-ws-'));
  const stopped = withStop(rt);
  const r = (await submit(rt, { text: EDICT, tier: 'lite', multiAgent: true })) as { taskId: string };
  await waitFor(() => rt.tasks.get(r.taskId)!.gate?.kind === 'final' || stateOf(rt, r.taskId) === 'Blocked', 20000, 'final gate');
  await tick();
  assert.equal(stopped.length, 0, 'waiting for 御批 is not done');
  decideGate(rt, r.taskId, { approve: true });
  assert.equal(stateOf(rt, r.taskId), 'Done');
  await waitFor(() => stopped.length > 0, 3000, 'model stopped');
  assert.deepEqual(stopped, [['llama-server', 'mlx_vlm server']]);
  const audit = fs.readFileSync(path.join(rt.opts.dataDir, 'audit.jsonl'), 'utf8');
  assert.ok(audit.includes('local_model_stopped'));
  assert.ok(rt.activities().some((a) => a.content.includes('已关掉「Mock」的本地模型')));
  rt.dispose();
  await mock.close();
});

test('办完关模型: not while another edict is working; that one ending (here: cancelled) stops it', async () => {
  const mock = await startMockLlm({ delayFor: (c) => (c.lastUser.includes('慢的') ? 40 : undefined) });
  const rt = makeRuntime(mock.url);
  rt.updateSettings({ finalGate: true });
  rt.setWorkspace(tmpDir('edict-ws-'));
  const stopped = withStop(rt, ['llama-server'], 300);
  const a = (await submit(rt, { text: EDICT, tier: 'lite', multiAgent: true })) as { taskId: string };
  await waitFor(() => rt.tasks.get(a.taskId)!.gate?.kind === 'final', 20000, 'a at final gate');
  const b = (await submit(rt, { text: `慢的 ${EDICT}`, tier: 'lite', multiAgent: true })) as { taskId: string };
  await waitFor(() => rt.tasks.get(b.taskId)!.nodes.some((n) => n.status === 'running'), 20000, 'b running');
  decideGate(rt, a.taskId, { approve: true });
  await tick(500);
  assert.equal(stopped.length, 0, 'b is still working');
  rt.cancel(b.taskId);
  await waitFor(() => stopped.length > 0, 3000, 'stopped after b ended');
  rt.dispose();
  await mock.close();
});

test('办完关模型: a call in flight, a new call, or the service reporting work in progress keeps the model', async () => {
  const mock = await startMockLlm();
  const rt = makeRuntime(mock.url);
  const stopped = withStop(rt, ['llama-server'], 100);
  // a call in flight on the service
  rt.stopper.begin('mock');
  assert.equal(await rt.stopper.stopIfIdle('mock'), 'busy');
  rt.stopper.end('mock');
  // the service says another app is using it
  const realFetch = rt.opts.fetchImpl;
  let active = 1;
  rt.opts.fetchImpl = (u, i) => (u.endsWith('/health') ? Promise.resolve(new Response(JSON.stringify({ status: 'ok', active }), { status: 200 })) : realFetch(u, i));
  assert.equal(await rt.stopper.stopIfIdle('mock'), 'busy');
  active = 0;
  assert.equal(await rt.stopper.stopIfIdle('mock'), 'stopped');
  assert.equal(stopped.length, 1);
  // an edict ended, then a new call starts before the delay is up: the planned stop is dropped
  const ended = { id: 'JJC-x', state: 'Done', nodes: [{ providerId: 'mock' }] } as unknown as Task;
  rt.stopper.edictEnded(ended);
  rt.stopper.begin('mock', 'JJC-y');
  await tick(250);
  rt.stopper.end('mock');
  assert.equal(stopped.length, 1, 'no second stop');
  // a text that is part of Edict's own command line is never used
  const self = path.basename(process.execPath);
  if (self.length >= 3) {
    const p = rt.providers.find((x) => x.id === 'mock')!;
    rt.upsertProvider({ ...p, stopWhenDone: { enabled: true, processes: [self] } });
    assert.equal(await rt.stopper.stopIfIdle('mock'), 'off');
    assert.equal(stopped.length, 1);
  }
  // a remote service or the switch off: nothing
  const p = rt.providers.find((x) => x.id === 'mock')!;
  rt.upsertProvider({ ...p, stopWhenDone: { enabled: false, processes: ['llama-server'] } });
  assert.equal(await rt.stopper.stopIfIdle('mock'), 'off');
  rt.dispose();
  await mock.close();
});
