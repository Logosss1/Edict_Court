// 办完关模型: a local model service can have Edict end its model processes once the edicts that used it are done
// (finished, cancelled or stopped on an error), instead of the model staying in memory until the service's own
// idle timer. Only when no other edict is still working (one waiting on the emperor does not count), no call to
// that service is in flight here, and the service's /health (when it has one) reports no request in progress.
// The service must start the model again on the next request, as the local model switcher does.
// Processes are ended with `pkill -f`, the text matched literally; no shell is involved.
import { execFile } from 'node:child_process';
import type { ProviderConfig, Task } from '../../shared/types';
import { TERMINAL } from '../../shared/court';
import { stopsWhenDone } from '../../shared/localModel';
import { safeEnv } from '../services/exec';
import type { Runtime } from './runtime';

/** wait this long after an edict ends before stopping (a follow-up edict or a trailing call cancels it) */
export const STOP_DELAY_MS = 10_000;

export type StopOutcome = 'stopped' | 'busy' | 'off';

export const literalPattern = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Never end Edict itself (a text that is part of its own command line). */
function matchesSelf(text: string): boolean {
  return [process.execPath, ...process.argv].join(' ').includes(text);
}

export function pkillProcesses(texts: string[]): Promise<void> {
  if (process.platform === 'win32') return Promise.resolve();
  return Promise.all(texts.map((t) => new Promise<void>((resolve) => {
    execFile('pkill', ['-f', literalPattern(t)], { env: safeEnv(), timeout: 10_000 }, () => resolve());
  }))).then(() => undefined);
}

/** The service says it still has requests in progress (another app using it). No /health, or no answer: not busy. */
async function serviceBusy(rt: Runtime, p: ProviderConfig): Promise<boolean> {
  try {
    const r = await rt.opts.fetchImpl(`${new URL(p.baseUrl).origin}/health`, { method: 'GET', signal: AbortSignal.timeout(2000) });
    if (!r.ok) return false;
    const j = (await r.json()) as { active?: unknown } | null;
    return typeof j?.active === 'number' && j.active > 0;
  } catch {
    return false;
  }
}

export class ModelStopper {
  private inflight = new Map<string, number>();
  /** taskId → services it called during this run of Edict (nodes also record theirs) */
  private usedBy = new Map<string, Set<string>>();
  private timers = new Map<string, NodeJS.Timeout>();

  constructor(private rt: Runtime) {}

  begin(providerId: string, taskId?: string) {
    this.inflight.set(providerId, (this.inflight.get(providerId) ?? 0) + 1);
    if (taskId) {
      let s = this.usedBy.get(taskId);
      if (!s) this.usedBy.set(taskId, (s = new Set()));
      s.add(providerId);
    }
    this.cancel(providerId);
  }

  /** One model call: counted as in flight on its service until it returns or fails. */
  async track<T>(providerId: string, taskId: string | undefined, run: () => Promise<T>): Promise<T> {
    this.begin(providerId, taskId);
    try {
      return await run();
    } finally {
      this.end(providerId);
    }
  }

  end(providerId: string) {
    const n = (this.inflight.get(providerId) ?? 1) - 1;
    if (n > 0) this.inflight.set(providerId, n);
    else this.inflight.delete(providerId);
  }

  /** An edict finished, was cancelled or stopped on an error: plan to stop the local models it used. */
  edictEnded(task: Task) {
    const ids = new Set(this.usedBy.get(task.id) ?? []);
    for (const n of task.nodes) if (n.providerId) ids.add(n.providerId);
    if (TERMINAL.includes(task.state)) this.usedBy.delete(task.id);
    for (const id of ids) {
      if (!stopsWhenDone(this.rt.providers.find((p) => p.id === id))) continue;
      this.cancel(id);
      const t = setTimeout(() => {
        this.timers.delete(id);
        void this.stopIfIdle(id);
      }, this.rt.opts.modelStopDelayMs ?? STOP_DELAY_MS);
      t.unref?.();
      this.timers.set(id, t);
    }
  }

  /** An edict still working: not finished, not stopped on an error, not paused or waiting on the emperor. */
  private working(): Task | undefined {
    const waiting = new Set([...this.rt.approvals.values()].filter((a) => a.status === 'pending' && a.taskId).map((a) => a.taskId));
    return [...this.rt.tasks.values()].find((t) => !TERMINAL.includes(t.state) && t.state !== 'Blocked' && !t.paused && !t.gate && !waiting.has(t.id));
  }

  private idle(providerId: string) {
    return !this.inflight.get(providerId) && !this.working();
  }

  async stopIfIdle(providerId: string): Promise<StopOutcome> {
    const p = this.rt.providers.find((x) => x.id === providerId);
    if (!p || !stopsWhenDone(p)) return 'off';
    if (!this.idle(providerId) || (await serviceBusy(this.rt, p)) || !this.idle(providerId)) return 'busy';
    const texts = p.stopWhenDone!.processes.filter((t) => !matchesSelf(t));
    if (!texts.length) return 'off';
    await (this.rt.opts.stopProcesses ?? pkillProcesses)(texts);
    this.rt.audit.record('system', 'local_model_stopped', { provider: p.name, processes: texts });
    this.rt.activity('log', `旨意已办完，已关掉「${p.name}」的本地模型；下次用到时会自动再开。`);
    return 'stopped';
  }

  private cancel(providerId: string) {
    const t = this.timers.get(providerId);
    if (t) clearTimeout(t);
    this.timers.delete(providerId);
  }

  dispose() {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}
