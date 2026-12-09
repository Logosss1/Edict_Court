// End-to-end check of the slim app (MOCK LLM, real Electron, real git). Replaces flow.ts / features.ts, which drove
// the 2.2.0 screens. Covers: the four screens and three settings pages, 自动查找 finding nothing keeps the draft,
// adding a model, one task from 开始 to 验收并合并 with a single decision, the file in the editor, 在编辑器中打开.
import { _electron as electron } from 'playwright';
import electronBinary from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startMockLlm } from '../tests/mockLlm';

const SHOTS = process.env.SHOTS ?? '/tmp/edict-slim-shots';
fs.mkdirSync(SHOTS, { recursive: true });
const results: { step: string; ok: boolean; note?: string }[] = [];
const ok = (step: string, cond: boolean, note?: string) => {
  results.push({ step, ok: cond, note });
  console.log(`${cond ? '✔' : '✖'} ${step}${note ? ' — ' + note : ''}`);
};

(async () => {
  const mock = await startMockLlm({ delayMs: 5 });
  const dataDir = fs.mkdtempSync('/tmp/edict-slim-data-');
  const ws = fs.mkdtempSync('/tmp/edict-slim-ws-');
  fs.writeFileSync(path.join(ws, 'README.md'), '# demo\n');
  const git = (...a: string[]) => execFileSync('git', a, { cwd: ws, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('-c', 'user.email=t@x', '-c', 'user.name=t', 'add', '.');
  git('-c', 'user.email=t@x', '-c', 'user.name=t', 'commit', '-qm', 'init');
  // no API keys and no login shell: 自动查找 must come back empty (and nothing listens on Ollama's ports here)
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/API_KEY|_KEY$|TOKEN/i.test(k)) env[k] = v;
  env.SHELL = '/usr/bin/false';
  env.EDICT_E2E = '1';
  env.EDICT_DETECT_CLI = '0'; // the Claude Code / Codex on this Mac must not count
  const app = await electron.launch({ executablePath: electronBinary as unknown as string, args: [path.resolve('dist'), '--no-sandbox', `--edict-data-dir=${dataDir}`], env });
  const win = await app.firstWindow();
  const errors: string[] = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.setViewportSize({ width: 1440, height: 900 });
  await win.waitForSelector('.titlebar');
  const shot = (n: string) => win.screenshot({ path: path.join(SHOTS, `${n}.png`) });
  const inv = (m: string, ...a: unknown[]) => win.evaluate(([m, a]) => (window as any).edict.invoke(m, ...(a as unknown[])), [m, a] as const);
  const poll = async (f: (s: any) => boolean, ms = 30000) => {
    for (const end = Date.now() + ms; Date.now() < end; await win.waitForTimeout(200)) {
      const s = await inv('snapshot');
      if (f(s)) return s;
    }
    return null;
  };

  // 1. first screen: one task box, two modes, plain words
  await shot('01-first-screen');
  const modes = await win.$$eval('[data-testid=kb-empty] [role=radio]', (b) => b.map((x) => x.textContent?.trim()));
  ok('首屏两种做法：单人 / 制衡', JSON.stringify(modes) === JSON.stringify(['单人', '制衡']), modes.join(' / '));
  const body = await win.textContent('body');
  ok('工作台不出现宫廷用语', !/下旨|准奏|封驳|御批|奏折/.test(body ?? ''), (body?.match(/下旨|准奏|封驳|御批|奏折/g) ?? []).join(','));

  // 2. 自动查找 finds nothing: the draft stays
  await win.fill('[data-testid=kb-empty-input]', '写一个 greet 函数并测试');
  await win.click('[data-testid=auto-detect]');
  await win.waitForSelector('text=没找到可用的 Key 或本机模型', { timeout: 15000 }).catch(() => undefined);
  ok('自动查找没找到：给出提示', !!(await win.$('text=没找到可用的 Key 或本机模型')));
  ok('自动查找没找到：输入框里的任务还在', (await win.inputValue('[data-testid=kb-empty-input]')) === '写一个 greet 函数并测试');

  // 3. four screens in the side bar, three settings pages
  const gone: string[] = [];
  for (const id of ['schedules', 'designs', 'debate', 'monitor', 'templates', 'news', 'ceremony', 'sessions', 'officials', 'mcp', 'skills']) if (await win.$(`[data-testid=ab-${id}]`)) gone.push(id);
  await win.click('[data-testid=tb-settings]');
  const pages = await win.$$eval('.setc-nav .sn-i', (b) => b.map((x) => x.textContent?.trim()));
  ok('设置只有三页：模型 / 权限与运行 / 高级', JSON.stringify(pages) === JSON.stringify(['模型', '权限与运行', '高级']), pages.join(' / '));
  for (const id of ['permissions', 'advanced', 'providers']) {
    await win.click(`[data-testid=sn-${id}]`);
    await win.waitForTimeout(300);
    await shot(`02-settings-${id}`);
  }
  ok('侧栏没有已删掉的屏幕', gone.length === 0, gone.join(','));

  // 4. a model by hand (the 模型 page), then the task from the first screen
  await win.selectOption('[data-testid=add-provider]', 'custom');
  await win.fill('[data-testid=provider-baseurl]', mock.url);
  await win.fill('[data-testid=provider-key]', 'sk-e2e');
  await win.click('button:has-text("添加模型")');
  await win.fill('[data-testid=model-id] >> nth=0', 'mock-strong');
  await win.click('[data-testid=provider-save]');
  await win.waitForTimeout(400);
  ok('手动添加模型', ((await inv('snapshot')).providers ?? []).some((p: any) => p.models.length));
  await inv('setWorkspace', ws);
  await win.click('.tab:has-text("任务")');
  await win.waitForTimeout(400);
  const draft = (await win.$('[data-testid=kb-empty-input]')) ? await win.inputValue('[data-testid=kb-empty-input]') : '';
  ok('换页回来草稿仍在', draft === '写一个 greet 函数并测试', draft);
  if (!draft) await win.fill('[data-testid=kb-empty-input]', '写一个 greet 函数并测试');
  await win.click('[data-testid=kb-empty-send]');

  // 5. one decision: 验收并合并
  const stops: string[] = [];
  let done = null;
  for (const end = Date.now() + 60000; !done && Date.now() < end; ) {
    const card = await win.$('[data-testid=choice-card]');
    if (card) {
      stops.push(((await card.textContent()) ?? '').slice(0, 20));
      await win.keyboard.press('Enter');
      continue;
    }
    const merge = await win.$('[data-testid=gate-approve-merge]');
    if (merge) {
      stops.push('验收并合并');
      await shot('03-final-gate');
      await merge.click();
    }
    done = await poll((s) => s.tasks.some((t: any) => t.state === 'Done' && t.worktree?.status === 'merged'), 400);
  }
  ok('一个任务只停一次：验收并合并', stops.length === 1 && stops[0] === '验收并合并', stops.join(' | '));
  ok('改动合进了主工作区', fs.existsSync(path.join(ws, 'greet.js')) && git('status', '--porcelain') === '', git('log', '--oneline', '-2').replace(/\n/g, ' ; '));

  // 6. the file in the built-in editor; the 在编辑器中打开 button exists
  if (!(await win.$('.tree-row'))) await win.click('[data-testid=ab-explorer]');
  await win.waitForSelector('.tree-row:has-text("greet.js")', { timeout: 10000 }).catch(() => undefined);
  await win.click('.tree-row:has-text("greet.js")').catch(() => undefined);
  const editor = await win.waitForSelector('.monaco-editor', { timeout: 15000 }).then(() => true, () => false);
  ok('内置编辑器打开 Agent 写的文件', editor);
  ok('标题栏有「在编辑器中打开」', !!(await win.$('[data-testid=tb-open-editor]')));
  await shot('04-editor');

  ok('界面没有报错', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.close();
  await mock.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} ok · screenshots in ${SHOTS}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
