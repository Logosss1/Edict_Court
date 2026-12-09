// Edict for Mac — Electron main process.
import { app, BrowserWindow, Menu, Notification, dialog, ipcMain, nativeTheme, net, powerSaveBlocker, protocol, shell, type MenuItemConstructorOptions } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Runtime } from './runtime/runtime';
import { SafeStorageSecrets } from './secrets';
import { installOrchestrator, resumeAll } from './runtime/orchestrator';
import { autoDetectProviders, loginShellEnv } from './runtime/autoDetect';
import { loadSkills } from './runtime/extras';
import { buildApi } from './api';
import { installPreview, hardenContents, previewPage } from './previewHost';
import { TerminalManager } from './services/terminal';
import type { RuntimeEvent } from '../shared/types';
import { createAcpService, editorAgentServerConfig, type AcpService } from './acp';

const APP_NAME = 'Edict';
app.setName(APP_NAME);
const isMac = process.platform === 'darwin';
const DIST = __dirname; // dist/ (main.js lives here)
const smokeTest = process.argv.includes('--smoke-test');

// Optional isolated data dir for tests (never used by the packaged app unless explicitly passed)
const dataArg = process.argv.find((a) => a.startsWith('--edict-data-dir='));
if (dataArg) app.setPath('userData', dataArg.split('=')[1]);

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  // HTML 预览 of the open workspace (isolated partition; see previewHost.ts)
  { scheme: 'preview', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

let win: BrowserWindow | null = null;
let rt: Runtime;
let terminals: TerminalManager;
let acp: AcpService | null = null;
let fsWatcher: fs.FSWatcher | null = null;

if (!smokeTest && !app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

function send(e: RuntimeEvent) {
  if (win && !win.isDestroyed()) win.webContents.send('rt:event', e);
}

function notify(title: string, body: string) {
  if (!Notification.isSupported()) return;
  if (win && win.isFocused()) return; // in-app toasts cover the focused case
  const n = new Notification({ title, body, silent: false });
  n.on('click', () => win?.show());
  n.show();
}

function watchWorkspace(dir: string | null) {
  fsWatcher?.close();
  fsWatcher = null;
  if (!dir) return;
  let pending = new Set<string>();
  let timer: NodeJS.Timeout | null = null;
  try {
    fsWatcher = fs.watch(dir, { recursive: true }, (_ev, file) => {
      if (!file) return;
      const f = String(file).split(path.sep).join('/');
      if (/(^|\/)(node_modules|\.git)(\/|$)/.test(f)) return;
      pending.add(f);
      if (!timer)
        timer = setTimeout(() => {
          const paths = [...pending];
          send({ type: 'fs_changed', paths });
          void rt?.lsp.notifyFilesChanged(paths).catch(() => {});
          pending = new Set();
          timer = null;
        }, 300);
    });
  } catch (e) {
    console.warn('[watch] failed', e);
  }
}

function buildMenu() {
  const cmd = (command: string, arg?: unknown) => () => send({ type: 'menu', command, arg });
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [{ label: APP_NAME, submenu: [
          { role: 'about' as const, label: '关于 Edict' },
          { type: 'separator' as const },
          { label: '设置…', accelerator: 'Cmd+,', click: cmd('open-settings') },
          { type: 'separator' as const },
          { role: 'services' as const, label: '服务' },
          { type: 'separator' as const },
          { role: 'hide' as const, label: '隐藏 Edict' },
          { role: 'hideOthers' as const, label: '隐藏其他' },
          { role: 'unhide' as const, label: '全部显示' },
          { type: 'separator' as const },
          { role: 'quit' as const, label: '退出 Edict' },
        ] }]
      : []),
    { label: '文件', submenu: [
      { label: '打开文件夹…', accelerator: 'CmdOrCtrl+O', click: () => void openFolderDialog() },
      { label: '新建文件', accelerator: 'CmdOrCtrl+N', click: cmd('new-file') },
      { label: '保存', accelerator: 'CmdOrCtrl+S', click: cmd('save') },
      { label: '快速打开…', accelerator: 'CmdOrCtrl+P', click: cmd('quick-open') },
      { label: '关闭标签页', accelerator: 'CmdOrCtrl+W', click: cmd('close-tab') },
      ...(isMac ? [] : [{ type: 'separator' as const }, { role: 'quit' as const, label: '退出' }]),
    ] },
    { label: '编辑', submenu: [
      { role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' },
      { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' },
      { type: 'separator' },
      { label: '全局搜索', accelerator: 'CmdOrCtrl+Shift+F', click: cmd('global-search') },
    ] },
    { label: '视图', submenu: [
      { label: '切换 工作台 / 朝堂', accelerator: 'CmdOrCtrl+J', click: cmd('toggle-mode') },
      { label: '显示/隐藏 输入框', accelerator: 'CmdOrCtrl+L', click: cmd('toggle-composer') },
      { label: '聚焦 输入框', accelerator: 'CmdOrCtrl+I', click: cmd('focus-composer') },
      { label: '命令面板', accelerator: 'CmdOrCtrl+Shift+P', click: cmd('command-palette') },
      { label: '显示/隐藏 终端', accelerator: 'Ctrl+`', click: cmd('toggle-terminal') },
      { label: '显示/隐藏 侧栏', accelerator: 'CmdOrCtrl+B', click: cmd('toggle-sidebar') },
      { type: 'separator' },
      { role: 'resetZoom', label: '实际大小' }, { role: 'zoomIn', label: '放大' }, { role: 'zoomOut', label: '缩小' },
      { type: 'separator' },
      { role: 'togglefullscreen', label: '全屏' },
      ...(app.isPackaged ? [] : [{ role: 'reload' as const }, { role: 'toggleDevTools' as const }]),
    ] },
    { label: '任务', submenu: [
      { label: '任务', accelerator: 'CmdOrCtrl+Shift+K', click: cmd('open-panel', 'kanban') },
      { label: '历史', click: cmd('open-panel', 'memorials') },
      { label: '审计日志', click: cmd('open-panel', 'audit') },
    ] },
    { label: '设置', submenu: [
      { label: '模型', click: cmd('open-settings', 'providers') },
      { label: '权限与运行', click: cmd('open-settings', 'permissions') },
      { label: '高级（外部智能体、MCP、联网、外观、存储）', click: cmd('open-settings', 'advanced') },
    ] },
    { label: '朝堂（可选视图）', submenu: [
      { label: '上朝仪式', accelerator: 'CmdOrCtrl+Shift+U', click: cmd('ceremony') },
      { type: 'separator' },
      { label: '太和殿', accelerator: 'CmdOrCtrl+1', click: cmd('court-scene', 'taihe') },
      { label: '军机处值房', accelerator: 'CmdOrCtrl+2', click: cmd('court-scene', 'junjichu') },
      { label: '六部值房', accelerator: 'CmdOrCtrl+3', click: cmd('court-scene', 'liubu') },
      { label: '承天门告示区', accelerator: 'CmdOrCtrl+4', click: cmd('court-scene', 'chengtian') },
    ] },
    { role: 'windowMenu', label: '窗口' },
    { role: 'help', label: '帮助', submenu: [
      { label: '使用说明', click: cmd('open-panel', 'help') },
      { label: '打开数据目录', click: () => shell.openPath(rt.opts.dataDir) },
    ] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function openFolderDialog(): Promise<string | null> {
  if (!win) return null;
  const r = await dialog.showOpenDialog(win, { title: '打开工作区文件夹', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  rt.setWorkspace(r.filePaths[0]);
  watchWorkspace(r.filePaths[0]);
  return r.filePaths[0];
}

function createWindow() {
  win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 680,
    title: 'Edict',
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#16120f' : '#f6f1e7',
    ...(isMac ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 13 } } : {}),
    webPreferences: {
      preload: path.join(DIST, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false,
      webviewTag: true, // only for the HTML 预览 tab; guests are forced into the sandboxed preview partition
    },
  });
  win.once('ready-to-show', () => win?.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://')) e.preventDefault();
  });
  win.loadURL('app://edict/renderer/index.html');
  win.on('closed', () => (win = null));
}

function firstLaunchNotice() {
  const marker = path.join(rt.opts.dataDir, '.first-launch-ack');
  if (fs.existsSync(marker) || smokeTest || process.env.EDICT_E2E) return;
  void dialog
    .showMessageBox({
      type: 'info',
      title: '欢迎使用 Edict',
      message: '首次启动须知',
      detail: [
        '1. 本安装包未经 Apple 签名与公证。若 macOS 提示"无法验证开发者"，请在「系统设置 → 隐私与安全性」中点击「仍要打开」。仅从可信来源获取安装包。',
        `2. 数据存放位置：${rt.opts.dataDir}（任务、审计、会话、技能）。本地存储不是安全沙箱。`,
        `3. API Key 使用系统钥匙串加密（safeStorage${(rt.opts.secrets.encrypted ? '：可用' : '：不可用，已退化为本地编码存储')}），不会写入日志与审计。`,
        '4. 外发请求范围：仅发往「设置 › 模型」里的模型服务地址（含自动查找到的），以及你在「设置 › 高级」里主动开启的联网搜索和添加的 MCP 服务。',
        '5. Agent 只能在所打开的工作区内读写；高风险命令（删除、提权、推送、网络外发等）必须经你确认。',
      ].join('\n\n'),
      buttons: ['知道了'],
    })
    .then(() => fs.writeFileSync(marker, new Date().toISOString()));
}

app.whenReady().then(async () => {
  const dataDir = path.join(app.getPath('userData'), 'EdictData');
  protocol.handle('app', (req) => {
    const u = new URL(req.url);
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    const file = path.normalize(path.join(DIST, rel));
    if (!file.startsWith(DIST + path.sep)) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  rt = new Runtime({
    dataDir,
    fetchImpl: (url, init) => net.fetch(url, init as RequestInit) as unknown as Promise<Response>,
    secrets: new SafeStorageSecrets(dataDir),
    version: app.getVersion(),
    platform: process.platform,
    resourcesDir: DIST,
    notify,
    previewPage,
    // MCP OAuth login opens the system browser (http/https only)
    openExternal: (url) => {
      if (/^https?:\/\//.test(url)) return shell.openExternal(url);
    },
  });
  installPreview(rt, (url) => send({ type: 'preview_blocked', url }));
  installOrchestrator(rt);
  // 零配置: first launch with no model service → find one on this Mac (shell env keys, local Ollama)
  if (!rt.providers.length && !process.env.EDICT_E2E) {
    const r0 = rt;
    void loginShellEnv()
      .then((env) => autoDetectProviders(r0, env, r0.opts.fetchImpl))
      .then((r) => { if (r.added.length) send({ type: 'toast', level: 'info', message: `已自动接入：${r.added.map((a) => a.name).join('、')}，可以直接开始任务` }); })
      .catch(() => undefined);
  }
  loadSkills(rt);
  rt.mcp.load();
  nativeTheme.themeSource = rt.settings.theme;
  terminals = new TerminalManager((id, kind, payload) => win?.webContents.send('term:event', { id, kind, payload }));
  // ACP: external editors drive Edict over a 0600 local socket; off until the emperor turns it on
  acp = createAcpService(rt, { confirmClient: confirmAcpClient, confirmWorkspace: confirmAcpWorkspace, highRiskInEdictOnly: rt.settings.acpHighRiskInEdictOnly !== false, log: (l) => console.log(l) });
  const followAcp = (on: boolean) => void acp?.setEnabled(on).catch((err) => send({ type: 'toast', level: 'error', message: `编辑器接入（ACP）无法启动：${(err as Error).message}` }));
  followAcp(!!rt.settings.acpEnabled);
  // the Mac does not go to sleep while a task is working (not while it waits for you)
  let awake: number | null = null;
  const followAwake = () => {
    const want = [...rt.tasks.values()].some((t) => !['Done', 'Cancelled', 'Blocked', 'PendingConfirm', 'Pending'].includes(t.state) && ![...rt.approvals.values()].some((a) => a.taskId === t.id));
    if (want && awake == null) awake = powerSaveBlocker.start('prevent-app-suspension');
    else if (!want && awake != null) {
      powerSaveBlocker.stop(awake);
      awake = null;
    }
  };
  rt.on((e) => {
    send(e);
    if (e.type === 'task' || e.type === 'approval') followAwake();
    if (e.type === 'workspace') {
      watchWorkspace(e.workspace);
      // servers whose config depends on the workspace are restarted for the new folder
      for (const [n, entry] of Object.entries(rt.mcp.config.mcpServers)) if (JSON.stringify(entry).includes('workspaceFolder') || entry.command) rt.mcp.restart(n);
    }
    if (e.type === 'settings') {
      nativeTheme.themeSource = e.settings.theme;
      // the settings page toggles this live; open ACP sessions read it on their next approval
      if (acp) acp.host.opts.highRiskInEdictOnly = e.settings.acpHighRiskInEdictOnly !== false;
      followAcp(!!e.settings.acpEnabled);
    }
  });
  const api = buildApi(rt, terminals, {
    openFolderDialog,
    getWindow: () => win,
    acpStatus: () => {
      const running = new Set(acp?.host.activeSessions() ?? []);
      // the settings page polls this every few seconds: one summary per session, not every turn's full text
      const sessions = (acp?.host.listSessions() ?? []).map((s) => ({
        id: s.id, cwd: s.cwd, modeId: s.modeId, client: s.client, createdAt: s.createdAt, updatedAt: s.updatedAt, turns: s.turns.length,
        lastUser: s.turns[s.turns.length - 1]?.user.slice(0, 300), taskIds: s.turns.flatMap((t) => (t.taskId ? [t.taskId] : [])).reverse().slice(0, 10), running: running.has(s.id),
      }));
      return { enabled: !!rt.settings.acpEnabled, listening: !!acp?.server.listening, socketPath: acp?.socketPath ?? '', connections: acp?.server.connections ?? 0, approvedClients: acp?.server.approvedClients() ?? [], sessions };
    },
    acpEditorConfig: () => editorAgentServerConfig({ appExecutable: process.execPath, bridgeScript: path.join(DIST, 'acp-bridge.js') }),
  });
  ipcMain.handle('rt:invoke', async (_e, method: string, args: unknown[]) => {
    const fn = (api as Record<string, (...a: unknown[]) => unknown>)[method];
    if (typeof fn !== 'function') throw new Error(`未知 API：${method}`);
    return fn(...(Array.isArray(args) ? args : []));
  });
  buildMenu();
  createWindow();
  watchWorkspace(rt.workspace?.root ?? null);
  firstLaunchNotice();
  resumeAll(rt);
  if (smokeTest) {
    setTimeout(() => {
      console.log('[smoke] ok', JSON.stringify({ tasks: rt.tasks.size, dataDir }));
      app.quit();
    }, 3000);
  }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

async function confirmAcpClient(info: { name?: string; title?: string; version?: string }): Promise<boolean> {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  const name = info.title || info.name || '未知编辑器';
  const opts = {
    type: 'warning' as const,
    buttons: ['允许', '拒绝'],
    defaultId: 1,
    cancelId: 1,
    message: `编辑器「${name}」请求接入 Edict（ACP）`,
    detail: `${info.name ?? ''} ${info.version ?? ''}\n允许后，该编辑器可以在当前工作区提交任务、让 Agent 执行并回应权限请求（高风险操作仍须在 Edict 里确认）。仅本次运行期间有效。`,
  };
  const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
  return r.response === 0;
}

async function confirmAcpWorkspace({ cwd, current }: { cwd: string; current: string | null }): Promise<boolean> {
  const opts = { type: 'question' as const, buttons: ['切换', '不切换'], defaultId: 1, cancelId: 1, message: '编辑器要在另一个文件夹工作', detail: `编辑器要求的工作区：${cwd}\n当前打开的：${current ?? '（无）'}\n切换后 Edict 的工作区也会随之改变。` };
  const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
  return r.response === 0;
}

app.on('web-contents-created', (_e, contents) => {
  hardenContents(contents);
  contents.session.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'clipboard-sanitized-write' || permission === 'notifications'));
});

app.on('before-quit', () => {
  try {
    void acp?.dispose();
    terminals?.killAll();
    rt?.dispose();
  } catch (e) {
    console.error(e);
  }
});

app.on('window-all-closed', () => {
  if (!isMac || smokeTest) app.quit();
});
