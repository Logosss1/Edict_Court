// 100x 验收: one ordinary task from submit to Done, counting every time the user has to stop and decide.
// Same mock model, same repo, same task text. APP_DIR picks the build (default: this checkout's dist).
// Output: one JSON line { app, decisions, kinds, submitToDoneMs, launchToReadyMs }.
import { _electron as electron } from 'playwright';
import electronBinary from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startMockLlm } from '../tests/mockLlm';

(async () => {
  const appDir = process.env.APP_DIR ?? path.resolve('dist');
  const mock = await startMockLlm({ delayMs: 5 });
  const dataDir = fs.mkdtempSync('/tmp/edict-measure-data-');
  const ws = fs.mkdtempSync('/tmp/edict-measure-ws-');
  fs.writeFileSync(path.join(ws, 'README.md'), '# demo\n');
  const git = (...a: string[]) => execFileSync('git', a, { cwd: ws, stdio: 'ignore' });
  git('init', '-q');
  git('-c', 'user.email=m@x', '-c', 'user.name=m', 'add', '.');
  git('-c', 'user.email=m@x', '-c', 'user.name=m', 'commit', '-qm', 'init');

  const t0 = Date.now();
  const app = await electron.launch({ executablePath: electronBinary as unknown as string, args: [appDir, '--no-sandbox', `--edict-data-dir=${dataDir}`], env: { ...process.env, EDICT_E2E: '1' } });
  const win = await app.firstWindow();
  await win.setViewportSize({ width: 1440, height: 900 });
  await win.waitForSelector('.titlebar');
  const launchToReadyMs = Date.now() - t0;
  const inv = (m: string, ...a: unknown[]) => win.evaluate(([m, a]) => (window as any).edict.invoke(m, ...(a as unknown[])), [m, a] as const);
  await inv('upsertProvider', { id: '', name: 'mock', preset: 'custom', protocol: 'openai-chat', baseUrl: mock.url, models: [{ id: 'mock-strong', inputPrice: 0, outputPrice: 0, contextWindow: 128000 }, { id: 'mock-economy', inputPrice: 0, outputPrice: 0, contextWindow: 128000 }], enabled: true }, 'sk-x');
  await inv('setWorkspace', ws);
  await win.waitForTimeout(600);

  await win.fill('#composer-input', '写一个 greet 函数并测试');
  const t1 = Date.now();
  await win.click('[data-testid=composer-send]');
  const kinds: string[] = [];
  let done = false;
  while (!done && Date.now() - t1 < 90000) {
    const minutes = await win.$('[data-testid=grill-minutes] [data-testid=grill-ok]');
    if (minutes) { kinds.push('细问纪要'); await minutes.click(); await win.waitForTimeout(250); continue; }
    const card = await win.$('[data-testid=choice-card]');
    if (card) { kinds.push(((await card.textContent()) ?? '').replace(/\s+/g, ' ').slice(0, 24)); await win.keyboard.press('Enter'); await win.waitForTimeout(250); continue; }
    const gate = (await win.$('[data-testid=gate-approve-merge]')) ?? (await win.$('[data-testid=gate-approve]'));
    if (gate) { kinds.push('最终验收'); await gate.click(); await win.waitForTimeout(250); continue; }
    const snap: any = await inv('snapshot');
    done = snap.tasks.some((t: any) => t.state === 'Done');
    if (!done) await win.waitForTimeout(200);
  }
  const submitToDoneMs = Date.now() - t1;
  // the change has to land in the real checkout (merged) or be waiting for one more decision
  await win.waitForTimeout(1500);
  const snap: any = await inv('snapshot');
  const t = snap.tasks.find((x: any) => x.state === 'Done');
  const wt = t?.worktree?.status ?? 'none';
  const landed = fs.readdirSync(ws).filter((f) => /greet/.test(f));
  const pendingAfter = snap.approvals?.filter?.((a: any) => a.status === 'pending').length ?? 0;
  console.log(JSON.stringify({ app: appDir, done, decisions: kinds.length + pendingAfter, kinds, pendingAfter, worktree: wt, landed, submitToDoneMs, launchToReadyMs }));
  await app.close();
  await mock.close?.();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
