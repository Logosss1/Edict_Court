// Upgrade check (runbook step 6): make data with the released 2.1.1, then open the same data folder with this build.
// OLD_APP = 2.1.1's Edict.app (mounted from its dmg); NEW: this checkout's dist (or NEW_APP = a packaged Edict.app).
// MOCK LLM, real git. Prints what was kept, and ✔ / ✖ per check.
import { _electron as electron, type ElectronApplication, type Page } from 'playwright';
import electronBinary from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startMockLlm } from '../tests/mockLlm';

const OLD_APP = process.env.OLD_APP ?? '/Volumes/Edict/Edict.app';
const NEW_APP = process.env.NEW_APP;
const results: { step: string; ok: boolean; note?: string }[] = [];
const ok = (step: string, cond: boolean, note?: string) => {
  results.push({ step, ok: cond, note });
  console.log(`${cond ? '✔' : '✖'} ${step}${note ? ' — ' + note : ''}`);
};

async function launch(exe: string, args: string[], dataDir: string): Promise<{ app: ElectronApplication; win: Page; errors: string[] }> {
  const app = await electron.launch({ executablePath: exe, args: [...args, '--no-sandbox', `--edict-data-dir=${dataDir}`], env: { ...process.env, EDICT_E2E: '1' } });
  const win = await app.firstWindow();
  const errors: string[] = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.setViewportSize({ width: 1440, height: 900 });
  await win.waitForSelector('.titlebar', { timeout: 30000 });
  return { app, win, errors };
}
const invoker = (win: Page) => (m: string, ...a: unknown[]) => win.evaluate(([m, a]) => (window as any).edict.invoke(m, ...(a as unknown[])), [m, a] as const) as Promise<any>;

(async () => {
  const mock = await startMockLlm({ delayMs: 3 });
  const dataDir = fs.mkdtempSync('/tmp/edict-upgrade-data-');
  const ws = fs.mkdtempSync('/tmp/edict-upgrade-ws-');
  fs.writeFileSync(path.join(ws, 'README.md'), '# demo\n');
  const git = (...a: string[]) => execFileSync('git', a, { cwd: ws, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('-c', 'user.email=t@x', '-c', 'user.name=t', 'add', '.');
  git('-c', 'user.email=t@x', '-c', 'user.name=t', 'commit', '-qm', 'init');

  // ── 1. 2.1.1 makes the data
  const oldExe = path.join(OLD_APP, 'Contents/MacOS/Edict');
  const old = await launch(oldExe, [], dataDir);
  const inv1 = invoker(old.win);
  const version1 = (await inv1('snapshot')).version;
  await inv1('updateSettings', { permissionMode: 'auto', grillAsk: false });
  await inv1('upsertProvider', { id: 'mock', name: 'Mock（升级测试）', preset: 'custom', protocol: 'openai-chat', baseUrl: mock.url, enabled: true, models: [{ id: 'mock-strong', inputPrice: 0, outputPrice: 0, contextWindow: 128000 }, { id: 'mock-economy', inputPrice: 0, outputPrice: 0, contextWindow: 128000 }] }, 'sk-upgrade');
  await inv1('setWorkspace', ws);
  const sub: any = await inv1('submit', { text: '写一个 greet 函数并测试', tier: 'lite', multiAgent: true, forceEdict: true });
  const taskId = sub.taskId;
  for (const end = Date.now() + 60000; Date.now() < end; await old.win.waitForTimeout(250)) {
    const s = await inv1('snapshot');
    for (const a of s.approvals ?? []) if (a.status === 'pending') await inv1('decideApproval', a.id, true, a.choices?.find((c: any) => c.approve)?.id);
    const t = s.tasks.find((x: any) => x.id === taskId);
    if (t?.gate?.kind === 'final') await inv1('decideGate', taskId, { approve: true });
    if (t?.state === 'Done' && t.worktree?.status !== 'active') break;
    if (t?.state === 'Done' && t.worktree?.status === 'active') await inv1('worktreeFinish', taskId, 'merge');
  }
  await inv1('scheduleSave', { title: '每小时跑测试（升级测试）', text: '跑一遍测试并汇报', workspace: ws, tier: 'solo', rule: { kind: 'interval', hours: 1 }, permission: 'readonly', stop: { kind: 'never' }, missed: 'skip', enabled: true });
  await inv1('updateSettings', { permissionMode: 'ask' });
  const before = await inv1('snapshot');
  const t1 = before.tasks.find((x: any) => x.id === taskId);
  console.log(`2.1.1 (${version1}) made: task ${taskId} ${t1?.state} / worktree ${t1?.worktree?.status} · providers ${before.providers.length} · permission ${before.settings.permissionMode} · schedules ${before.schedules?.length ?? 0}`);
  ok('2.1.1 里任务办完并合并', t1?.state === 'Done' && t1?.worktree?.status === 'merged');
  await old.app.close();

  // ── 2. this build opens the same folder
  const neu = NEW_APP ? await launch(path.join(NEW_APP, 'Contents/MacOS/Edict'), [], dataDir) : await launch(electronBinary as unknown as string, [path.resolve('dist')], dataDir);
  const inv2 = invoker(neu.win);
  await neu.win.waitForTimeout(1500);
  const after = await inv2('snapshot');
  const t2 = after.tasks.find((x: any) => x.id === taskId);
  ok('新版能打开旧任务，状态和标题不变', !!t2 && t2.state === t1.state && t2.title === t1.title, `${t2?.state} · ${t2?.title}`);
  ok('旧任务的汇报和改动记录还在', !!t2?.result?.summary && (t2?.changes?.length ?? 0) === (t1?.changes?.length ?? 0), `changes ${t2?.changes?.length}`);
  ok('旧任务的工作树状态还在（merged）', t2?.worktree?.status === 'merged');
  const p = after.providers.find((x: any) => x.id === 'mock');
  ok('模型服务还在，Key 还在', !!p && p.hasKey && p.models.length === 2);
  const ping = await inv2('testProvider', 'mock', 'mock-strong').catch((e: Error) => ({ ok: false, error: e.message }));
  ok('测试连接成功', !!ping?.ok, JSON.stringify(ping).slice(0, 120));
  ok('手动设过的权限（询问）保留', after.settings.permissionMode === 'ask', after.settings.permissionMode);
  ok('定时旨意不再有入口（新版没有定时功能）', (after.schedules ?? []).length === 0);
  await neu.win.waitForTimeout(3000);
  const later = await inv2('snapshot');
  ok('打开后没有冒出新的任务（定时没有触发）', later.tasks.length === after.tasks.length, `${later.tasks.length}`);
  // the old task in the UI
  await neu.win.click('.tab:has-text("任务")').catch(() => undefined);
  await neu.win.waitForTimeout(500);
  ok('界面没有报错', neu.errors.length === 0, neu.errors.slice(0, 3).join(' | '));
  await neu.win.screenshot({ path: '/tmp/edict-upgrade-after.png' });
  await neu.app.close();
  await mock.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} ok · data folder ${dataDir}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
