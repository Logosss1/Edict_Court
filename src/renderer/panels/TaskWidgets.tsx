// Task widgets shared by the workbench and the court overlays (same actions, same data).
import { useEffect, useState } from 'react';
import type { MinistryId, ModelRef, Plan, RequirementCheck, Requirements, RevertResult, RunNode, Subtask, Task, TaskState } from '../../shared/types';
import { VERDICT_LABEL, VERDICT_MARK, normReqId, reqLabel } from '../../shared/requirements';
import { tierLabel } from '../../shared/reasoning';
import { AGENT_MAP, MINISTRIES, PLAIN_STATE_LABEL, TERMINAL } from '../../shared/court';
import { call } from '../api';
import { toast, useStore, openTab, openSettings } from '../store';
import { Icon } from '../common/Icon';
import { deptOptions, roleInfo } from '../common/roles';
import { Markdown } from '../common/Markdown';
import { fmtCost, fmtTokens, usageTokens } from '../common/format';
import { guestLabel, useGuests } from '../common/guests';
import { LanesEditor, lanesOffered, startLanes } from './Lanes';

export const PIPE: { key: string; label: string; states: TaskState[] }[] = [
  { key: 'edict', label: '开始', states: ['Pending'] },
  { key: 'taizi', label: '分拣者', states: ['Taizi'] },
  { key: 'zhongshu', label: '规划者', states: ['Zhongshu'] },
  { key: 'menxia', label: '审查者', states: ['Menxia'] },
  { key: 'shangshu', label: '分派者', states: ['Assigned', 'Next'] },
  { key: 'liubu', label: '执行者', states: ['Doing'] },
  { key: 'report', label: '汇报', states: ['Review', 'PendingConfirm'] },
  { key: 'done', label: '完成', states: ['Done'] },
];

export function Pipeline({ task }: { task: Task }) {
  const pipe = task.tier === 'solo' ? PIPE.filter((p) => ['edict', 'liubu', 'done'].includes(p.key)).map((p) => (p.key === 'liubu' ? { ...p, label: '单人 Agent执行' } : p)) : PIPE;
  const state = task.state === 'Blocked' ? task.resumeState ?? 'Doing' : task.state;
  const idx = pipe.findIndex((p) => p.states.includes(state));
  const rejects = task.reviews.filter((r) => r.verdict === 'reject').length;
  return (
    <div className="pipeline">
      {pipe.map((p, i) => (
        <div key={p.key} className={`pipe-step ${i < idx || task.state === 'Done' ? 'done' : ''} ${i === idx && task.state !== 'Done' ? (task.state === 'Blocked' ? 'blocked' : task.gate ? 'gate' : 'active') : ''} ${task.state === 'Cancelled' ? 'cancelled' : ''}`}>
          <span className="pipe-dot" />
          <span className="pipe-label">
            {p.label}
            {p.key === 'menxia' && rejects > 0 && <sup className="reject-count" title="打回次数">驳{rejects}</sup>}
          </span>
        </div>
      ))}
    </div>
  );
}

export function TaskControls({ task, compact }: { task: Task; compact?: boolean }) {
  const terminal = TERMINAL.includes(task.state);
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  return (
    <div className="task-controls">
      {!terminal && !task.paused && (
        <button className="btn sm" onClick={() => act(() => call('pause', task.id))} title="叫停：所有Agent在下一步前停下">
          <Icon name="pause" size={12} /> {compact ? '' : '叫停'}
        </button>
      )}
      {!terminal && task.paused && (
        <button className="btn sm primary" onClick={() => act(() => call('resume', task.id))}>
          <Icon name="play" size={12} /> {compact ? '' : '恢复'}
        </button>
      )}
      {task.state === 'Blocked' && (
        <button className="btn sm" onClick={() => act(() => call('unblock', task.id))} title="重试全部失败节点并恢复">
          <Icon name="retry" size={12} /> 恢复执行
        </button>
      )}
      {!terminal && (
        <button className="btn sm danger" onClick={() => act(async () => {
          if (await call<boolean>('confirm', `确定取消任务「${task.title}」？`, task.state === 'Doing' || task.state === 'Menxia' ? '此为高风险流转（执行中/审议中取消），需你亲自确认。已产生的文件改动不会自动撤回。' : undefined)) await call('cancel', task.id, '你取消');
        })}>
          <Icon name="stop" size={12} /> {compact ? '' : '取消'}
        </button>
      )}
    </div>
  );
}

export function UsageLine({ task }: { task: Task }) {
  const used = usageTokens(task.usage);
  const capped = !!task.budget.maxTokens;
  const pct = capped ? Math.min(100, (used / task.budget.maxTokens) * 100) : 0;
  return (
    <div className="usage-line" title={`输入 ${task.usage.inputTokens} · 输出 ${task.usage.outputTokens} · 缓存命中 ${task.usage.cachedTokens} · 调用 ${task.usage.calls} 次${task.usage.estimated ? '（部分为估算）' : ''}`} data-testid="usage-line">
      <Icon name="zap" size={12} /> {fmtTokens(used)} {capped ? `/ ${fmtTokens(task.budget.maxTokens)} tokens` : 'tokens（预算不限）'} · {fmtCost(task.usage.costUsd)}
      {task.estimate && <span className="muted"> · 预估 {fmtTokens(task.estimate.tokens)} / {fmtCost(task.estimate.costUsd)}</span>}
      {capped && <div className="budget-bar"><div style={{ width: `${pct}%`, background: pct > 90 ? '#d0453a' : pct > 70 ? '#d8a84e' : '#4fa38a' }} /></div>}
    </div>
  );
}

// ───────── Plan editor (L2: 你朱笔涂改规划者方案) ─────────
export function PlanEditor({ plan, onChange, readOnly, task }: { plan: Plan; onChange?: (p: Plan) => void; readOnly?: boolean; task?: Task }) {
  const depts = deptOptions(task);
  const gi = useGuests();
  const usable = (gi?.guests ?? []).filter((g) => g.enabled && g.found);
  const deptDefault = gi?.settings.deptDefault ?? {};
  const lanesOk = lanesOffered(task, gi);
  const set = (patch: Partial<Plan>) => onChange?.({ ...plan, ...patch });
  const setSub = (i: number, patch: Partial<Subtask>) => set({ subtasks: plan.subtasks.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const nextId = () => {
    let n = plan.subtasks.length + 1;
    while (plan.subtasks.some((s) => s.id === `S${n}`)) n++;
    return `S${n}`;
  };
  return (
    <div className={`plan-editor ${readOnly ? 'ro' : ''}`}>
      <label className="pe-label">方案概述</label>
      <textarea className="input" rows={2} value={plan.summary} readOnly={readOnly} onChange={(e) => set({ summary: e.target.value })} />
      {plan.requirements && <RequirementsEditor plan={plan} readOnly={readOnly} onChange={(p) => onChange?.(p)} check={task?.requirementChecks?.at(-1)} />}
      <label className="pe-label">子任务（{plan.subtasks.length}）</label>
      {plan.subtasks.map((s, i) => (
        <div key={i} className="pe-sub" style={{ borderLeftColor: roleInfo(task, s.dept).color }}>
          <div className="pe-row">
            <span className="pe-id">{s.id}</span>
            <input className="input" value={s.title} readOnly={readOnly} onChange={(e) => setSub(i, { title: e.target.value })} placeholder="标题" />
            <select className="input" value={s.dept} disabled={readOnly} onChange={(e) => setSub(i, { dept: e.target.value as MinistryId })}>
              {depts.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
              {!depts.some((m) => m.id === s.dept) && <option value={s.dept}>{roleInfo(task, s.dept).name}</option>}
            </select>
            {(usable.length > 0 || (s.executor && s.executor !== 'self')) && task?.tier !== 'solo' && !s.lanes?.length && (
              <select className="input pe-exec" value={s.executor ?? ''} disabled={readOnly} onChange={(e) => setSub(i, { executor: e.target.value || undefined })} title="由谁办：本部Agent，或请本机的外部智能体代办" data-testid={`pe-exec-${s.id}`}>
                <option value="">默认：{deptDefault[s.dept] ? `外部智能体 ${guestLabel(gi, deptDefault[s.dept]!)}` : '本部Agent'}</option>
                <option value="self">本部Agent办</option>
                {usable.map((g) => (
                  <option key={g.id} value={g.id}>外部智能体 {g.name}</option>
                ))}
                {s.executor && s.executor !== 'self' && !usable.some((g) => g.id === s.executor) && <option value={s.executor}>外部智能体 {guestLabel(gi, s.executor)}（不可用）</option>}
              </select>
            )}
            {lanesOk && s.suggestAttempts && <span className="pe-tag sug" title={`规划者：${s.suggestAttempts}`} data-testid={`pe-suggest-${s.id}`}>建议多试</span>}
            {!readOnly && lanesOk && s.effect === 'write' && !s.lanes?.length && (
              <button className="btn sm pe-lanes-btn" onClick={() => setSub(i, { lanes: startLanes(s) })} title="排班：让两三路人马各在自己的工作树里同时办这个子任务，审查者评分后你选一路合入（多花一份费用）" data-testid={`pe-lanes-btn-${s.id}`}>
                <Icon name="layers" size={12} /> 排班
              </button>
            )}
            {!readOnly && (
              <button className="icon-btn" title="删去此子任务" onClick={() => set({ subtasks: plan.subtasks.filter((_, k) => k !== i).map((x) => ({ ...x, dependsOn: x.dependsOn.filter((d) => d !== s.id) })) })}>
                <Icon name="trash" size={13} />
              </button>
            )}
          </div>
          <textarea className="input" rows={2} value={s.detail} readOnly={readOnly} onChange={(e) => setSub(i, { detail: e.target.value })} placeholder="做法" />
          <div className="pe-row">
            <span className="muted small">验收</span>
            <input className="input" value={s.acceptance} readOnly={readOnly} onChange={(e) => setSub(i, { acceptance: e.target.value })} />
            <span className="muted small">依赖</span>
            <input className="input pe-deps" value={s.dependsOn.join(',')} readOnly={readOnly} onChange={(e) => setSub(i, { dependsOn: e.target.value.split(/[,，\s]+/).filter(Boolean) })} placeholder="S1,S2" />
          </div>
          {plan.requirements && (
            <div className="pe-row">
              <span className="muted small">负责</span>
              <CoversInput value={s.covers ?? []} readOnly={readOnly} onCommit={(covers) => setSub(i, { covers })} />
              {s.supplement && <span className="pe-tag">补办</span>}
            </div>
          )}
          {(lanesOk || readOnly) && <LanesEditor sub={s} readOnly={readOnly} onChange={(lanes) => setSub(i, { lanes })} />}
        </div>
      ))}
      {!readOnly && (
        <button className="btn sm" onClick={() => set({ subtasks: [...plan.subtasks, { id: nextId(), title: '', dept: (depts[0]?.id ?? 'bingbu') as MinistryId, detail: '', acceptance: '', dependsOn: [] }] })}>
          <Icon name="plus" size={12} /> 增补子任务
        </button>
      )}
      <label className="pe-label">风险</label>
      <textarea className="input" rows={2} value={plan.risks.join('\n')} readOnly={readOnly} onChange={(e) => set({ risks: e.target.value.split('\n').filter(Boolean) })} />
    </div>
  );
}

/** 需求说明 (2.1): goal, numbered acceptance criteria (with the latest check's verdicts), out of scope, constraints. */
function RequirementsEditor({ plan, onChange, readOnly, check }: { plan: Plan; onChange: (p: Plan) => void; readOnly?: boolean; check?: RequirementCheck }) {
  const r = plan.requirements!;
  // any edit by the emperor makes the 需求说明 his own (no longer derived from the acceptance lines)
  const setReq = (patch: Partial<Requirements>, subtasks = plan.subtasks) => onChange({ ...plan, subtasks, requirements: { ...r, ...patch, derived: undefined } });
  const lines = (v: string) => v.split('\n').map((x) => x.trim()).filter(Boolean);
  const nextId = () => {
    let n = r.criteria.length + 1;
    while (r.criteria.some((c) => c.id === `R${n}`)) n++;
    return `R${n}`;
  };
  const verdict = (id: string) => check?.items.find((i) => i.id === id);
  return (
    <div className="pe-req" data-testid="plan-requirements">
      <label className="pe-label">需求说明{r.derived ? <span className="muted"> · 由各子任务的验收标准整理</span> : null}</label>
      <div className="pe-row"><span className="muted small">目标</span><input className="input" value={r.goal} readOnly={readOnly} onChange={(e) => setReq({ goal: e.target.value })} placeholder="一两句话说清要达成什么" /></div>
      {r.criteria.map((c, k) => {
        const v = verdict(c.id);
        return (
          <div key={c.id} className="pe-row pe-crit" data-testid={`req-${c.id}`}>
            <span className="pe-id">{reqLabel(c.id)}</span>
            <input className="input" value={c.text} readOnly={readOnly} onChange={(e) => setReq({ criteria: r.criteria.map((x, j) => (j === k ? { ...x, text: e.target.value } : x)) })} placeholder="可以核对的验收标准" />
            {v && (
              <span className={`pe-verdict ${v.verdict}`} title={[v.evidence && `证据：${v.evidence}`, v.note].filter(Boolean).join('\n') || VERDICT_LABEL[v.verdict]}>
                {VERDICT_MARK[v.verdict]} {VERDICT_LABEL[v.verdict]}
              </span>
            )}
            {!readOnly && (
              <button className="icon-btn" title="删去这条" onClick={() => setReq({ criteria: r.criteria.filter((_, j) => j !== k) }, plan.subtasks.map((s) => (s.covers?.includes(c.id) ? { ...s, covers: s.covers.filter((x) => x !== c.id) } : s)))}>
                <Icon name="trash" size={13} />
              </button>
            )}
          </div>
        );
      })}
      {!readOnly && (
        <button className="btn sm" onClick={() => setReq({ criteria: [...r.criteria, { id: nextId(), text: '' }] })}>
          <Icon name="plus" size={12} /> 增补一条验收标准
        </button>
      )}
      {(!readOnly || r.outOfScope.length > 0) && (
        <div className="pe-row"><span className="muted small">不做</span><textarea className="input" rows={1} value={r.outOfScope.join('\n')} readOnly={readOnly} onChange={(e) => setReq({ outOfScope: lines(e.target.value) })} placeholder="明确不做的事，一行一条" /></div>
      )}
      {(!readOnly || r.constraints.length > 0) && (
        <div className="pe-row"><span className="muted small">约束</span><textarea className="input" rows={1} value={r.constraints.join('\n')} readOnly={readOnly} onChange={(e) => setReq({ constraints: lines(e.target.value) })} placeholder="必须遵守的规矩，一行一条" /></div>
      )}
    </div>
  );
}

/** 「负责」: the criteria a subtask delivers, typed as 需1,需2 (R1 / 1 also accepted). */
function CoversInput({ value, onCommit, readOnly }: { value: string[]; onCommit: (v: string[]) => void; readOnly?: boolean }) {
  const shown = value.map(reqLabel).join(',');
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = () => onCommit([...new Set(text.split(/[,，、\s]+/).map(normReqId).filter((x): x is string => !!x))]);
  return <input className="input pe-deps" value={text} readOnly={readOnly} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} placeholder="需1,需2" />;
}

// ───────── Gate card: 批准 / 打回 / 涂改 ─────────
export function GateCard({ task, variant = 'pane', onDecided }: { task: Task; variant?: 'pane' | 'court'; onDecided?: (approve: boolean) => void }) {
  const g = task.gate!;
  const [plan, setPlan] = useState<Plan | null>(task.plan ? JSON.parse(JSON.stringify(task.plan)) : null);
  const [comment, setComment] = useState('');
  const [targets, setTargets] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => setPlan(task.plan ? JSON.parse(JSON.stringify(task.plan)) : null), [task.plan, g.since]);
  const planGate = task.state === 'Menxia' && (g.kind === 'plan' || g.kind === 'reject_limit');
  const edited = planGate && plan && JSON.stringify(plan) !== JSON.stringify(task.plan);
  const decide = async (approve: boolean, unlimited = false, merge = false) => {
    if (!approve && !comment.trim() && g.kind !== 'budget') return toast('打回须附批注理由', 'warn');
    setBusy(true);
    try {
      await call('decideGate', task.id, { approve, comment, plan: planGate && edited ? plan : undefined, reworkTargets: targets, ...(unlimited ? { unlimited: true } : {}), ...(merge ? { merge: true } : {}) });
      toast(unlimited ? '已不限预算，任务跑完为止' : merge ? '已验收并合并' : approve ? (edited ? '已朱笔涂改并批准' : '批准') : '已打回', approve ? 'success' : 'warn');
      onDecided?.(approve);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const lastMenxia = [...task.reviews].reverse().find((r) => r.reviewer === 'menxia');
  return (
    <div className={`gate-card gate-${g.kind} ${variant}`} data-testid="gate-card">
      <div className="gate-head">
        <Icon name="scroll" size={15} /> <b>{g.kind === 'plan' ? '确认计划' : g.kind === 'final' ? '汇报待验收' : g.kind === 'budget' ? '预算超限' : g.kind === 'reject_limit' ? '打回超限 · 请裁决' : '待批'}</b>
        <span className="muted small">{g.message}</span>
      </div>
      {lastMenxia && planGate && (
        <div className={`review-note ${lastMenxia.verdict}`}>
          审查者{lastMenxia.verdict === 'approve' ? '批准' : '打回'}（第 {lastMenxia.round} 轮）：{lastMenxia.comment}
          {lastMenxia.issues.length > 0 && <ul>{lastMenxia.issues.map((x, i) => <li key={i}>{x}</li>)}</ul>}
        </div>
      )}
      {planGate && plan && <PlanEditor plan={plan} onChange={setPlan} task={task} />}
      {g.kind === 'final' && (
        <div className="gate-report">
          <Markdown text={task.result?.summary || '（无汇报正文）'} />
          <ChangesList task={task} />
          {task.plan && task.tier !== 'solo' && (
            <div className="rework-pick">
              <span className="muted small">若打回，发回返工的子任务：</span>
              {task.plan.subtasks.map((s) => (
                <label key={s.id} className="chk">
                  <input type="checkbox" checked={targets.includes(s.id)} onChange={(e) => setTargets(e.target.checked ? [...targets, s.id] : targets.filter((x) => x !== s.id))} /> {s.id} {roleInfo(task, s.dept).name}
                </label>
              ))}
              <span className="muted small">（不选则全部返工）</span>
            </div>
          )}
        </div>
      )}
      {g.kind !== 'budget' && <textarea className="input" rows={2} placeholder="批注（打回时必填；批准时可选）" value={comment} onChange={(e) => setComment(e.target.value)} />}
      <div className="gate-actions">
        {g.kind === 'final' && task.worktree?.status === 'active' && (
          <button className="btn primary zhunzou" disabled={busy} onClick={() => decide(true, false, true)} title={`验收通过，并把 ${task.worktree.branch} 合并进主工作区`} data-testid="gate-approve-merge">
            <Icon name="merge" size={13} /> 验收并合并
          </button>
        )}
        <button className={`btn ${g.kind === 'final' && task.worktree?.status === 'active' ? '' : 'primary zhunzou'}`} disabled={busy} onClick={() => decide(true)} data-testid="gate-approve">
          <Icon name="check" size={13} /> {g.kind === 'budget' ? '追加预算，继续' : edited ? '朱笔涂改 · 放行' : '批准'}
        </button>
        {g.kind === 'budget' && (
          <button className="btn" disabled={busy} onClick={() => decide(true, true)} title="这个任务不再设 Token 和费用上限，一直跑到办完" data-testid="gate-unlimited">
            <Icon name="zap" size={13} /> 不限预算，跑完为止
          </button>
        )}
        <button className="btn danger fengbo" disabled={busy} onClick={() => decide(false)} data-testid="gate-reject">
          <Icon name="x" size={13} /> {g.kind === 'budget' ? '取消任务' : '打回'}
        </button>
      </div>
    </div>
  );
}

/**
 * E3 撤回 with the conflict step: when files changed again after the agent wrote them nothing is touched,
 * and the emperor may force it (overwriting those later edits). Returns the final result, or null if cancelled.
 */
export async function runRevert<R extends RevertResult>(what: string, fn: (force?: boolean) => Promise<R>): Promise<R | null> {
  try {
    let r = await fn();
    if (r.conflicts.length) {
      const list = r.conflicts.slice(0, 6).join('、') + (r.conflicts.length > 6 ? ` 等 ${r.conflicts.length} 个` : '');
      if (!(await call<boolean>('confirm', `${what}未执行：有文件在Agent改过之后又被改动`, `${list}\n\n强制撤回会覆盖这些后来的改动（包括你自己的编辑）。仍要撤回吗？`))) return null;
      r = await fn(true);
    }
    if (r.reverted.length) toast(`已撤回 ${r.reverted.length} 个文件${r.skipped.length ? `；${r.skipped.length} 个大文件无法撤回` : ''}`, 'success');
    else if (r.skipped.length) toast(`没有可撤回的内容：${r.skipped.length} 个大文件未保存原内容`, 'warn');
    else toast('没有需要撤回的改动', 'info');
    return r;
  } catch (e) {
    toast((e as Error).message, 'error');
    return null;
  }
}

/** 撤回本任务改动: every unreverted change of the edict, after a confirm. */
export async function revertTaskChanges(task: Task) {
  const files = new Set(task.changes.filter((c) => !c.reverted).map((c) => c.path));
  const cmd = task.changes.some((c) => !c.reverted && c.via === 'command');
  if (!(await call<boolean>('confirm', `撤回「${task.title}」的全部文件改动？`, `${files.size} 个文件会恢复到Agent动手之前${cmd ? '（包括命令产生的改动）' : ''}。撤回会记入审计，任务本身不会取消。`))) return;
  await runRevert('撤回本任务改动', (force) => call<RevertResult>('revertTask', task.id, force));
}

export function ChangesList({ task, onOpen }: { task: Task; onOpen?: (path: string) => void }) {
  const latest = new Map<string, (typeof task.changes)[number][]>();
  for (const c of task.changes) latest.set(c.path, [...(latest.get(c.path) ?? []), c]);
  if (!latest.size) return <div className="muted small">（本任务无文件改动）</div>;
  const openDiff = async (path: string) => {
    const list = latest.get(path)!;
    if (list.some((c) => c.binary)) return toast('二进制文件，不显示文本差异', 'info');
    const first = list.find((c) => !c.reverted) ?? list[0];
    const last = [...list].reverse().find((c) => !c.reverted) ?? list[list.length - 1];
    const [before, after] = await Promise.all([first.beforeHash ? call<string>('blob', first.beforeHash) : '', last.afterHash ? call<string>('blob', last.afterHash) : '']);
    if (onOpen) onOpen(path);
    openTab({ id: `diff:task:${task.id}:${path}`, kind: 'diff', title: `${path.split('/').pop()} · ${task.id}`, diff: { original: before ?? '', modified: after ?? '', path, label: `任务 ${task.id} 的改动` } });
  };
  return (
    <div className="changes-list">
      <div className="muted small">文件改动（系统记录）· {latest.size} 个文件</div>
      {[...latest.entries()].map(([p, list]) => {
        const last = list[list.length - 1];
        const reverted = list.every((c) => c.reverted);
        return (
          <div key={p} className={`change-row ${reverted ? 'reverted' : ''}`}>
            <span className={`git-badge git-${last.op === 'create' ? 'added' : last.op === 'delete' ? 'deleted' : 'modified'}`}>{last.op === 'create' ? 'A' : last.op === 'delete' ? 'D' : 'M'}</span>
            <span className={`tree-name ${last.oversize ? '' : 'clickable'}`} onClick={() => !last.oversize && openDiff(p)} title={last.oversize ? '超过快照大小上限：只记录了改动，没有保存内容，无法查看差异或撤回' : undefined}>{p}</span>
            {list.some((c) => c.via === 'command') && <span className="chg-tag cmd" title={[...new Set(list.filter((c) => c.via === 'command').map((c) => c.command ?? ''))].join('\n')} data-testid="change-via-command">命令改动 · {shortCmd(list.find((c) => c.via === 'command')?.command)}</span>}
            {list.some((c) => c.via === 'guest') && <span className="chg-tag guest" title="外部智能体用它自带的工具改的（没有经过 Edict 的工具，由快照对比发现）" data-testid="change-via-guest">外部智能体 {list.find((c) => c.via === 'guest')?.command}</span>}
            {last.oversize && <span className="chg-tag" data-testid="change-oversize">大文件 · 不可撤回</span>}
            {last.binary && !last.oversize && <span className="chg-tag">二进制</span>}
            <span className="muted small">{AGENT_MAP[last.agentId]?.name} · {list.length} 次</span>
            <code className="muted small">{last.afterHash?.slice(0, 8) ?? '—'}</code>
            {!reverted && last.op !== 'delete' && /\.(html?|svg)$/i.test(p) && (
              <button className="icon-btn" title="在内置浏览器预览" onClick={() => void import('../workbench/PreviewView').then((m) => m.openPreview(p))} data-testid="change-preview">
                <Icon name="play" size={12} />
              </button>
            )}
            {!reverted && !last.oversize && (
              <button className="icon-btn" title="撤回此文件的最近一次改动" onClick={async () => {
                const c = [...list].reverse().find((x) => !x.reverted)!;
                try {
                  await call('revertChange', task.id, c.id);
                  toast(`已撤回 ${p}`, 'success');
                } catch (e) {
                  if (await call<boolean>('confirm', (e as Error).message, '仍要强制撤回吗？')) await call('revertChange', task.id, c.id, true);
                }
              }}>
                <Icon name="retry" size={12} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

const shortCmd = (c?: string) => (!c ? 'cmd' : c.length > 28 ? `${c.slice(0, 27)}…` : c);

export function StateLabel({ task }: { task: Task }) {
  return <>{PLAIN_STATE_LABEL[task.state]}{task.paused ? ' · 已叫停' : ''}{task.gate ? ' · 待验收' : ''}</>;
}

export function useSelectedTask() {
  const id = useStore((s) => s.ui.selectedTaskId);
  return useStore((s) => (id ? s.tasks.find((t) => t.id === id) : undefined));
}

const ERR_KIND: Record<string, string> = { auth: 'API Key / 权限问题', config: '模型或接入方式不被支持', param: '思考参数不被接受', billing: '余额或额度不足', rate: '触发限流', server: '模型服务错误', network: '网络不通', timeout: '请求超时', context: '超出上下文长度', other: '模型调用失败' };
const PROTO_SHORT: Record<string, string> = { 'openai-chat': 'Chat Completions', 'openai-responses': 'Responses', 'anthropic-messages': 'Messages' };

/** Actionable card for a node that failed on a model call: what went wrong, what to do, one-click fixes. */
export function ModelErrorCard({ task, node }: { task: Task; node: RunNode }) {
  const providers = useStore((s) => s.providers);
  const e = node.errorInfo!;
  const [pick, setPick] = useState('');
  const models = providers.filter((p) => p.enabled).flatMap((p) => p.models.map((m) => ({ key: `${p.id}::${m.id}`, label: `${m.label || m.id} · ${p.name}` })));
  const alt = models.filter((m) => m.key !== `${e.providerId}::${e.model}`);
  const retryWith = async () => {
    const key = pick || alt[0]?.key;
    if (!key) return toast('没有其他可用模型，请先在「模型配置」中添加', 'warn');
    const [providerId, model] = key.split('::');
    try {
      await call('retryNodeWithModel', task.id, node.id, { providerId, model } as ModelRef);
      toast(`已改用 ${model} 重试：${node.label}`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };
  const provider = providers.find((p) => p.id === e.providerId);
  const terminal = ['Done', 'Cancelled'].includes(task.state);
  return (
    <div className="err-card" data-testid="model-error-card">
      <div className="err-h"><Icon name="alert" size={14} /> {node.label} · {ERR_KIND[e.kind] ?? '模型调用失败'}</div>
      <div className="err-meta">
        {e.model ?? node.model} · {provider?.name ?? e.providerId} · {PROTO_SHORT[e.protocol ?? ''] ?? e.protocol}{e.status ? ` · HTTP ${e.status}` : ''}{node.effort ? ` · 思考 ${tierLabel(node.effort)}` : ''}
      </div>
      <div className="err-hint">{e.hint}</div>
      {!terminal && (
        <div className="err-actions">
          <button className="btn sm" onClick={() => openSettings('providers')}><Icon name="cpu" size={12} /> 打开模型配置</button>
          {alt.length > 0 && (
            <>
              <select className="input sm" value={pick || alt[0].key} onChange={(ev) => setPick(ev.target.value)} data-testid="err-model-pick">
                {alt.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
              </select>
              <button className="btn sm primary" onClick={retryWith} data-testid="retry-with-model"><Icon name="retry" size={12} /> 换模型重试</button>
            </>
          )}
          <button className="btn sm" onClick={() => call('retryNode', task.id, node.id).then(() => toast(`局部重试：${node.label}`, 'success')).catch((err) => toast(err.message, 'error'))}>原模型重试</button>
        </div>
      )}
      <details><summary>服务返回的原始信息</summary><pre>{e.raw}</pre></details>
    </div>
  );
}

/** The most recent failed node that carries model-error details (for pane / detail views). */
export function failedModelNode(task: Task): RunNode | undefined {
  return [...task.nodes].reverse().find((n) => n.status === 'failed' && n.errorInfo);
}
