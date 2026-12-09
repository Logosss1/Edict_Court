// 办完关模型: helpers shared by the 模型服务 page and the main process.
import type { ProviderConfig } from './types';

const MAX_PROCESSES = 8;

/** A service on this Mac (127.x, localhost, ::1): the only kind whose model processes Edict may end. */
export function isLoopbackUrl(url: string): boolean {
  try {
    const h = new URL(url.trim()).hostname;
    return h === 'localhost' || h === '[::1]' || h === '::1' || /^127\.\d+\.\d+\.\d+$/.test(h);
  } catch {
    return false;
  }
}

/** Trimmed, de-duplicated process texts (3–200 characters, at most 8); undefined when off and empty. */
export function cleanStopWhenDone(v: unknown): ProviderConfig['stopWhenDone'] {
  if (!v || typeof v !== 'object') return undefined;
  const x = v as { enabled?: unknown; processes?: unknown };
  const list = Array.isArray(x.processes) ? x.processes : [];
  const processes = [...new Set(list.filter((p): p is string => typeof p === 'string').map((p) => p.trim()).filter((p) => p.length >= 3 && p.length <= 200))].slice(0, MAX_PROCESSES);
  if (!x.enabled && !processes.length) return undefined;
  return { enabled: !!x.enabled, processes };
}

/** On and usable: enabled service, loopback base_url, the switch on and at least one process text. */
export function stopsWhenDone(p: ProviderConfig | undefined): boolean {
  return !!p && p.enabled && !!p.stopWhenDone?.enabled && p.stopWhenDone.processes.length > 0 && isLoopbackUrl(p.baseUrl);
}
