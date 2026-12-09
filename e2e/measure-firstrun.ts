// 100x 验收: first launch → first task submitted, on a Mac with a local model running (a mock on Ollama's port).
// Counts what the user has to click / type before the task can start. MODE=old drives 2.2.0's settings form
// (the only way there); MODE=slim uses 自动查找 on the first screen. Real API keys are kept out (env stripped).
import { _electron as electron } from 'playwright';
import electronBinary from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { startMockLlm } from '../tests/mockLlm';

(async () => {
  const mode = process.env.MODE ?? 'slim';
  const appDir = process.env.APP_DIR ?? path.resolve('dist');
  const mock = await startMockLlm({ delayMs: 5, port: 11434 });
  const dataDir = fs.mkdtempSync('/tmp/edict-first-data-');
  const ws = fs.mkdtempSync('/tmp/edict-first-ws-');
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/API_KEY|_KEY$|TOKEN/i.test(k)) env[k] = v;
  env.SHELL = '/usr/bin/false'; // no login-shell keys either
  env.EDICT_E2E = '1';
  env.EDICT_DETECT_CLI = '0'; // measure the Ollama path; a logged-in CLI would be found first
  const t0 = Date.now();
  const app = await electron.launch({ executablePath: electronBinary as unknown as string, args: [appDir, '--no-sandbox', `--edict-data-dir=${dataDir}`], env });
  const win = await app.firstWindow();
  await win.setViewportSize({ width: 1440, height: 900 });
  await win.waitForSelector('.titlebar');
  const inv = (m: string, ...a: unknown[]) => win.evaluate(([m, a]) => (window as any).edict.invoke(m, ...(a as unknown[])), [m, a] as const);
  let actions = 0;
  const act = async (f: () => Promise<unknown>) => {
    actions++;
    await f();
  };
  if (mode === 'old') {
    await act(() => win.click('[data-testid=tb-settings]'));
    await act(() => win.click('[data-testid=sn-providers]'));
    await act(() => win.selectOption('[data-testid=add-provider]', 'ollama'));
    await act(() => win.click('button:has-text("添加模型")'));
    const ids = await win.$$('[data-testid=model-id]');
    await act(() => ids[0].fill('mock-strong'));
    await act(() => win.click('[data-testid=provider-save]'));
    await act(() => win.click('.tab:has-text("旨意看板")'));
  } else {
    await act(() => win.click('[data-testid=auto-detect]'));
  }
  const poll = async (f: (s: any) => boolean, ms = 15000) => {
    for (const end = Date.now() + ms; Date.now() < end; await win.waitForTimeout(200)) if (f(await inv('snapshot'))) return true;
    return false;
  };
  const got = await poll((s) => (s.providers ?? []).some((p: any) => p.models?.length));
  const providers: any[] = (await inv('snapshot')).providers ?? [];
  await inv('setWorkspace', ws); // 打开文件夹: one click + the system dialog, same in both builds
  actions++;
  await win.waitForTimeout(500);
  const box = (await win.$('[data-testid=kb-empty-input]')) ? 'kb' : 'composer';
  await act(() => win.fill(box === 'kb' ? '[data-testid=kb-empty-input]' : '#composer-input', '写一个 greet 函数并测试'));
  await act(() => win.click(box === 'kb' ? '[data-testid=kb-empty-send]' : '[data-testid=composer-send]'));
  const submitted = await poll((s) => (s.tasks ?? []).length > 0);
  console.log(JSON.stringify({ mode, app: appDir, modelReady: got, submitted, actionsBeforeSubmit: actions, providers: providers.map((p) => `${p.name}: ${p.models.map((m: any) => m.id).join('/')}`), launchToSubmitMs: Date.now() - t0 }));
  await app.close();
  await mock.close();
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
