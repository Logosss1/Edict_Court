// Agent pane: task switcher, live activity, gates, and the 开始 composer.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, setUI, selectTask, openTaskTab, openPanel, openSettings, toast, getState } from '../store';
import { call } from '../api';
import { Icon } from '../common/Icon';
import { Markdown } from '../common/Markdown';
import { StateChip, fmtCost, fmtTokens, fmtAgo } from '../common/format';
import { PICK_TIERS, TIER_SHORT, TERMINAL } from '../../shared/court';
import { BUILTIN_DESIGN_ID } from '../../shared/design';
import type { ModelRef, Tier } from '../../shared/types';
import { ActivityStream } from './ActivityStream';
import { EffortSlider } from '../common/EffortSlider';
import { tip } from '../common/Tip';
import { GateCard, ModelErrorCard, Pipeline, TaskControls, UsageLine, failedModelNode, revertTaskChanges, useSelectedTask } from '../panels/TaskWidgets';
import { OtherPendingNotice, PendingChoices } from './ChoiceCard';
import { PlanCard } from './PlanCard';
import { GrillPanel } from './GrillCard';
import { openWorktreeDialog, worktreeLabel } from './WorktreeDialog';
import { useMcpPicker } from './McpPicker';

export function AgentPane() {
  const task = useSelectedTask();
  const tasks = useStore((s) => s.tasks);
  const composerHidden = useStore((s) => s.ui.composerHidden);
  const lastChat = useStore((s) => s.ui.lastChat);
  const [pickerOpen, setPickerOpen] = useState(false);
  const recent = useMemo(() => [...tasks].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30), [tasks]);
  return (
    <div className="ap">
      <div className="ap-head">
        <button className="ap-picker" onClick={() => setPickerOpen(!pickerOpen)} data-testid="task-picker">
          <Icon name="scroll" size={14} />
          <span className="ellipsis">{task ? task.title : '新任务'}</span>
          <Icon name="chevronDown" size={12} />
        </button>
        <button className="icon-btn" {...tip('新任务', '清空当前任务，写一道新的', undefined, 'below')} onClick={() => { selectTask(null); setUI({ composerHidden: false, lastChat: null }); setTimeout(() => document.querySelector<HTMLTextAreaElement>('#composer-input')?.focus(), 30); }}>
          <Icon name="plus" size={15} />
        </button>
        {task && (
          <button className="icon-btn" {...tip('任务详情', '在编辑区打开这个任务的完整记录', undefined, 'below')} onClick={() => openTaskTab(task.id)}>
            <Icon name="external" size={14} />
          </button>
        )}
        {task && (
          <button className="icon-btn" {...tip('在朝堂中查看', '切到像素朝堂，看Agent们正在怎么办这件事', undefined, 'below')} onClick={() => setUI({ mode: 'court', courtScene: task.state === 'Doing' ? 'liubu' : 'taihe' })}>
            <Icon name="crown" size={14} />
          </button>
        )}
      </div>
      {pickerOpen && (
        <div className="ap-picklist" onMouseLeave={() => setPickerOpen(false)}>
          {recent.length === 0 && <div className="muted pad small">尚无任务</div>}
          {recent.map((t) => (
            <div key={t.id} className={`ap-pick ${t.id === task?.id ? 'on' : ''}`} onClick={() => { selectTask(t.id); setPickerOpen(false); }}>
              <StateChip state={t.state} small />
              <span className="ellipsis">{t.title}</span>
              <span className="muted small">{TIER_SHORT[t.tier]} · {fmtAgo(t.updatedAt)}</span>
            </div>
          ))}
        </div>
      )}
      {task ? (
        <div className="ap-task">
          <div className="ap-task-head">
            <div className="ap-title-row">
              <StateChip state={task.state} />
              {task.design && !task.design.native ? <span className="tier-tag design-tag" title={`协同设计 ${task.design.name} v${task.design.version} · ${task.design.hash.slice(0, 12)}`}>{task.design.name} v{task.design.version}</span> : <span className="tier-tag">{TIER_SHORT[task.tier]}</span>}
              {task.worktree && task.worktree.status !== 'discarded' ? (
                <button className={`wt-chip ${task.worktree.status}`} {...tip(`分支 ${task.worktree.branch} · ${worktreeLabel(task)?.status}`, task.worktree.status === 'active' ? '这个任务在自己的 git 工作树里办，你的工作区不受影响；完成时再决定合并、保留分支或丢弃' : task.worktree.status === 'kept' ? '分支已保留，点开可合并或删除' : '已合并进主工作区', undefined, 'below')} onClick={() => (task.worktree!.status === 'merged' ? undefined : TERMINAL.includes(task.state) ? openWorktreeDialog(task.id) : undefined)} data-testid="ap-branch">
                  <Icon name="branch" size={11} /> {task.worktree.branch}
                </button>
              ) : <code className="muted small">{task.id}</code>}
              {task.paused && <span className="chip chip-sm warn">已叫停</span>}
            </div>
            <Pipeline task={task} />
            <UsageLine task={task} />
            <div className="ap-controls">
              <TaskControls task={task} />
              {task.changes.some((c) => !c.reverted) && (
                <button className="btn sm" {...tip('撤回本旨改动', '把这个任务改过的文件全部恢复原状（命令产生的改动也算）；任务本身不取消', undefined, 'below')} onClick={() => void revertTaskChanges(task)} data-testid="revert-task">
                  <Icon name="undo" size={12} /> 撤回本旨改动
                </button>
              )}
              {task.state === 'Blocked' && !failedModelNode(task) && <span className="muted small ellipsis" title={task.blockedReason}>⚠ {task.blockedReason}</span>}
              {task.nodes.some((n) => n.status === 'failed') && !failedModelNode(task) && (
                <button className="btn sm" onClick={() => openTaskTab(task.id)}>
                  <Icon name="retry" size={12} /> 局部重试…
                </button>
              )}
            </div>
          </div>
          {task.state === 'Blocked' && failedModelNode(task) && <ModelErrorCard task={task} node={failedModelNode(task)!} />}
          {task.gate && <GateCard key={task.gate.since} task={task} />}
          <div className="ap-stream">
            <ActivityStream taskId={task.id} header={<><GrillPanel task={task} /><PlanCard task={task} /></>} footer={<PendingChoices taskId={task.id} />} />
          </div>
          <OtherPendingNotice taskId={task.id} />
          {task.state === 'Done' && task.result?.summary && task.tier === 'solo' && null}
        </div>
      ) : (
        <div className="ap-empty">
          {lastChat ? (
            <div className="chat-reply">
              <div className="act-who" style={{ color: '#e0a526' }}>🤴 分拣者</div>
              <Markdown text={lastChat.reply} />
              <div className="muted small">分拣者判定为闲聊，未建任务。若需动手，请勾选「直接开始」。</div>
            </div>
          ) : (
            <Intro />
          )}
          <OtherPendingNotice taskId={null} />
        </div>
      )}
      {composerHidden ? (
        <button className="composer-pill" onClick={() => { setUI({ composerHidden: false }); void call('updateSettings', { composerHidden: false }); }} data-testid="composer-show">
          <Icon name="send" size={13} /> 开始 <kbd>⌘L</kbd>
        </button>
      ) : (
        <Composer />
      )}
    </div>
  );
}

function Intro() {
  const providers = useStore((s) => s.providers);
  const ws = useStore((s) => s.workspace);
  return (
    <div className="intro">
      <h3>说说要做什么</h3>
      <ul>
        <li><b>单人</b>：一个 Agent 直接做，最快、最省。</li>
        <li><b>制衡</b>：一个模型规划，另一个审查，通过后再执行。日常首选。</li>
      </ul>
      <p className="muted small">每个任务在自己的工作树里做，做完你看一遍改动，再决定合并或放弃。</p>
      {!providers.length && (
        <div className="notice">
          还没有可用的模型。<button className="link" onClick={() => void call('autoDetectProviders').catch(() => undefined)}>自动查找</button>或<button className="link" onClick={() => openSettings('providers')}>手动添加</button>。
        </div>
      )}
      {!ws && (
        <div className="notice">
          未打开工作区：Agent 将无法读写文件。<button className="link" onClick={() => call('openFolder')}>打开文件夹</button>
        </div>
      )}
    </div>
  );
}

export function Composer({ variant = 'pane' }: { variant?: 'pane' | 'court' }) {
  const settings = useStore((s) => s.settings);
  const providers = useStore((s) => s.providers);
  const selected = useSelectedTask();
  const [text, setText] = useState('');
  const [tier, setTier] = useState<Tier>(settings.defaultTier ?? 'lite');
  const [multi, setMulti] = useState(settings.multiAgent ?? true);
  const [model, setModel] = useState<string>(settings.routing?.strong ? `${settings.routing.strong.providerId}::${settings.routing.strong.model}` : '');
  const [debate, setDebate] = useState(!!settings.debateBeforePlan);
  const [effort, setEffortState] = useState<string>(settings.composerEffort ?? 'default');
  const setEffort = (v: string) => { setEffortState(v); void call('updateSettings', { composerEffort: v }); };
  const designs = useStore((s) => s.designs).filter((d) => d.status === 'active');
  const designId = settings.defaultDesign ?? BUILTIN_DESIGN_ID; // follows 「设为默认」 in the designs panel
  const design = designs.find((d) => d.id === designId) ?? designs.find((d) => d.native);
  const custom = !!design && !design.native;
  const setDesignId = (v: string) => void call('updateSettings', { defaultDesign: v });
  const [force, setForce] = useState(false);
  const [noGrill, setNoGrill] = useState(false);
  const [cont, setCont] = useState(false);
  const [busy, setBusy] = useState(false);
  const [est, setEst] = useState<{ tokens: number; costUsd: number; breakdown: string } | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const mcpPick = useMcpPicker(text, setText, ta); // `/` MCP prompts, `@` MCP resources
  const effTier: Tier = custom ? 'lite' : multi ? tier : 'solo';
  const canContinue = !!selected && selected.tier === 'solo' && !!selected.sessionId && effTier === 'solo';
  // 追加指示: while the selected edict is still being worked on, the box talks to it instead of starting a new one
  const live = variant === 'pane' && !!selected && !TERMINAL.includes(selected.state);
  const [oralPick, setOralPick] = useState<boolean | null>(null);
  useEffect(() => setOralPick(null), [selected?.id]);
  const oral = live && (oralPick ?? true);

  useEffect(() => {
    const draft = (window as unknown as { __edictDraft?: string }).__edictDraft;
    if (draft) {
      setText(draft);
      (window as unknown as { __edictDraft?: string }).__edictDraft = undefined;
    }
  }, []);

  useEffect(() => {
    const h = setTimeout(() => {
      const ref = parseModel(model);
      call('estimate', text || '示例', effTier, ref).then(setEst).catch(() => setEst(null));
    }, 250);
    return () => clearTimeout(h);
  }, [text, effTier, model]);

  useEffect(() => {
    if (!ta.current) return;
    ta.current.style.height = 'auto';
    ta.current.style.height = Math.min(260, ta.current.scrollHeight) + 'px';
  }, [text]);

  const models = providers.flatMap((p) => p.models.map((m) => ({ key: `${p.id}::${m.id}`, label: `${m.label || m.id}`, provider: p.name })));

  const sendOral = async (t: string) => {
    setBusy(true);
    try {
      const r = await call<{ to: string[]; waiting?: 'paused' | 'gate' | 'blocked' | 'idle' }>('oralOrder', selected!.id, t);
      setText('');
      const next = { paused: '任务已叫停，恢复后Agent会先读到', gate: '任务正等你验收，下一位开工的Agent会先读到；也可以直接在验收卡片里批示', blocked: '任务阻塞中，重试或继续后Agent会先读到', idle: '下一位开工的Agent会先读到并照办' } as const;
      toast(r.to.length ? `追加指示已送达 ${r.to.join('、')}，下一步就会照办` : `追加指示已记下：${next[r.waiting ?? 'idle']}`, 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    if (oral) return sendOral(t);
    if (!providers.length) {
      toast('请先在「模型配置」中添加模型服务', 'warn');
      openSettings('providers');
      return;
    }
    setBusy(true);
    try {
      const r = await call<{ kind: 'chat'; sessionId: string; reply: string } | { kind: 'task'; taskId: string }>('submit', {
        text: t, tier, multiAgent: custom ? true : multi, model: parseModel(model), effort, forceEdict: force, withDebate: !custom && tier === 'full' ? debate : false, sessionId: canContinue && cont ? selected!.sessionId : undefined,
        designId: custom ? design!.id : undefined, noGrill: effTier !== 'solo' && noGrill ? true : undefined,
      });
      setText('');
      setNoGrill(false);
      if (r.kind === 'chat') {
        selectTask(null);
        setUI({ lastChat: { sessionId: r.sessionId, reply: r.reply } });
        if (variant === 'court') toast(`分拣者：${r.reply.slice(0, 80)}`, 'info');
      } else {
        selectTask(r.taskId);
        setUI({ lastChat: null });
        void call('updateSettings', { defaultTier: tier, multiAgent: multi });
      }
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`composer ${variant} ${oral ? 'oral' : ''}`} data-testid="composer">
      {live && (
        <div className="oral-switch" role="radiogroup" aria-label="输入框用途">
          <button role="radio" aria-checked={oral} className={oral ? 'on' : ''} onClick={() => setOralPick(true)} {...tip('传追加指示', '对正在办的这个任务追加指示：正在干活的Agent下一步就会读到并照办，后面的审议、对照检查也按追加指示来', undefined, 'above')} data-testid="oral-mode">追加指示给本旨</button>
          <button role="radio" aria-checked={!oral} className={!oral ? 'on' : ''} onClick={() => setOralPick(false)} {...tip('新下任务', '另起一道新的任务，和正在办的这道无关', undefined, 'above')} data-testid="new-edict-mode">新下任务</button>
          {oral && <span className="muted small ellipsis">对「{selected!.title}」</span>}
        </div>
      )}
      <div className="mcp-pick-anchor">
      {mcpPick.popup}
      <textarea
        id={variant === 'pane' ? 'composer-input' : 'composer-input-court'}
        ref={ta}
        value={text}
        onChange={(e) => { setText(e.target.value); mcpPick.track(e.target); }}
        onSelect={(e) => mcpPick.track(e.currentTarget)}
        onFocus={(e) => mcpPick.track(e.currentTarget, true)}
        onBlur={(e) => mcpPick.track(e.currentTarget, false)}
 placeholder={oral ? '传追加指示：比如「不用凑满1万字，现在这样就行，收尾吧」。正在办事的Agent下一步就会读到并照办（⌘↵ 发送）' : custom ? `按协同设计「${design!.name}」开始…（⌘↵ 开始）` : multi ? '说说要做什么…（⌘↵ 开始；闲聊由分拣者直接回复）' : 'Solo：直接吩咐单人 Agent…（⌘↵ 发送）'}
        onKeyDown={(e) => {
          if (mcpPick.onKeyDown(e)) return;
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void send();
          }
        }}
        rows={3}
      />
      </div>
      {oral ? (
        <div className="composer-row">
          <span className="muted small">追加指示不会新建任务，也不经分拣</span>
          <span style={{ flex: 1 }} />
          <button className="btn primary send" disabled={busy || !text.trim()} onClick={send} {...tip('传追加指示', '交给正在办这个任务的Agent', '⌘↵', 'above')} data-testid="oral-send">
            <Icon name="send" size={13} /> {busy ? '传达中…' : '传追加指示'}
          </button>
        </div>
      ) : (<>
      <div className="composer-row">
        <select className="mini-select" value={model} onChange={(e) => setModel(e.target.value)} {...tip('主模型', 'Solo、规划者、审查者等要动脑的角色用它；分拣者、执行者等粗活用「模型配置」里的经济模型', undefined, 'above')}>
          {!models.length && <option value="">未配置模型</option>}
          {models.map((m) => (
            <option key={m.key} value={m.key}>{m.label} · {m.provider}</option>
          ))}
        </select>
        {designs.length > 1 && (
          <select className="mini-select design-pick" value={design?.id ?? BUILTIN_DESIGN_ID} onChange={(e) => setDesignId(e.target.value)} {...tip('协同设计', '这个任务按哪一套协作流程办；开始时锁定当时的版本', undefined, 'above')} data-testid="design-pick">
            {designs.map((d) => <option key={d.id} value={d.id}>{d.native ? '默认流程' : `${d.favorite ? '★ ' : ''}${d.name}`}{d.native ? '' : ` v${d.activeVersion}`}</option>)}
          </select>
        )}
        {!custom && <div className="tier-seg" role="radiogroup" aria-label="协同档位">
          {PICK_TIERS.map((t) => (
            <button key={t} role="radio" aria-checked={effTier === t} className={effTier === t ? 'on' : ''} {...tip(TIER_SHORT[t], TIER_DESC[t], undefined, 'above')} onClick={() => { if (t === 'solo') setMulti(false); else { setMulti(true); setTier(t); } }}>
              {TIER_SHORT[t]}
            </button>
          ))}
        </div>}
        <EffortSlider model={parseModel(model || models[0]?.key || "")} value={effort} onChange={setEffort} />
      </div>
      <div className="composer-row">
        {effTier === 'full' && !custom && (
          <label className="chk small" {...tip('朝堂议政', '规划前先让几位Agent辩论一轮，想得更周全，但更费 token', undefined, 'above')}>
            <input type="checkbox" checked={debate} onChange={(e) => setDebate(e.target.checked)} /> 朝堂议政
          </label>
        )}
        {effTier !== 'solo' && settings.grillAsk !== false && (
          <label className="chk small" {...tip('这道不必问', `开始后，${custom ? '协同设计里负责规划的角色' : '规划者'}会先把任务向你问清楚再规划；勾上，这一道就不问，直接规划`, undefined, 'above')} data-testid="no-grill">
            <input type="checkbox" checked={noGrill} onChange={(e) => setNoGrill(e.target.checked)} /> 这道不必问
          </label>
        )}
        {canContinue && (
          <label className="chk small" {...tip('续上一会话', '接着上一次的对话继续，AI 记得之前说过的内容', undefined, 'above')}>
            <input type="checkbox" checked={cont} onChange={(e) => setCont(e.target.checked)} /> 续上一会话
          </label>
        )}
        <span className="est" {...(est ? tip('预估花费', `按当前档位和模型估算：${est.breakdown}，实际以运行为准`, undefined, 'above') : {})}>
          {est ? `预估 ~${fmtTokens(est.tokens)} tok · ${fmtCost(est.costUsd)}` : ''}
        </span>
        <span style={{ flex: 1 }} />
        {variant === 'pane' && (
          <button className="icon-btn" {...tip('隐藏输入框', undefined, '⌘L', 'above')} onClick={() => { setUI({ composerHidden: true }); void call('updateSettings', { composerHidden: true }); }}>
            <Icon name="chevronDown" size={14} />
          </button>
        )}
        <button className="btn primary send" disabled={busy || !text.trim()} onClick={send} {...tip(multi || custom ? '开始' : '发送', multi || custom ? '把任务交给Agent办理' : '交给 Solo 办理', '⌘↵', 'above')} data-testid="composer-send">
          <Icon name="send" size={13} /> {busy ? '分拣中…' : multi || custom ? '开始' : '发送'}
        </button>
      </div>
      </>)}
    </div>
  );
}

const TIER_DESC: Record<Tier, string> = { solo: '一位 AI 独自办理，最快、最省 token，适合简单的事', lite: '分拣 → 规划 → 审查 → 执行 → 汇报，适合日常任务', full: '完整三省执行者：确认计划、分派、执行者并行、成果审议、你验收，适合复杂的长任务' };

export function parseModel(key: string): ModelRef | null {
  if (!key) return null;
  const [providerId, model] = key.split('::');
  return providerId && model ? { providerId, model } : null;
}

export function draftToComposer(text: string) {
  (window as unknown as { __edictDraft?: string }).__edictDraft = text;
  setUI({ composerHidden: false, mode: 'workbench' });
  selectTask(null);
  // remount composer to pick up draft
  setTimeout(() => {
    const el = document.querySelector<HTMLTextAreaElement>('#composer-input');
    if (el && !el.value) {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(el, text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    el?.focus();
  }, 60);
  void getState;
  void TERMINAL;
}
