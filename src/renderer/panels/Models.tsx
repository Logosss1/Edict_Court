// 模型配置 — providers (multi-protocol), routing, per-agent hot switch, runtime policy.
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { useStore, toast } from '../store';
import { call } from '../api';
import { Icon } from '../common/Icon';
import { EffortSelect, ModelSelect, effortDefaultLabel, useModelShort } from '../common/ModelPick';
import { AGENTS } from '../../shared/court';
import type { ModelInfo, ModelRef, SamplingParams, PermissionMode, ProbeRow, ProviderConfig, Protocol, ReasoningConfig, ReasoningDetectResult, ReasoningStyle, Settings } from '../../shared/types';
import { SamplingEditor } from '../common/SamplingEditor';
import { samplingSummary } from '../../shared/sampling';
import { isLoopbackUrl } from '../../shared/localModel';
import { STYLE_LABEL, STYLE_LEVELS, TIERS, TIER_LABEL, availableTiers, defaultTier, levelLabel, presetFor, tierHint, tierMap, type Tier } from '../../shared/reasoning';

interface Preset { id: string; name: string; protocol: Protocol; baseUrl: string; replayReasoning?: boolean; hint: string }

const PROTOCOLS: { id: Protocol; label: string }[] = [
  { id: 'openai-chat', label: 'OpenAI Chat Completions' },
  { id: 'anthropic-messages', label: 'Anthropic Messages' },
  { id: 'openai-responses', label: 'OpenAI Responses' },
];

export function Models() {
  return (
    <div className="panel">
      <div className="panel-head">
        <h2><Icon name="cpu" size={18} /> 模型配置</h2>
        <span className="muted small">兼容 OpenAI 协议 · Anthropic Messages · OpenAI Responses；base_url / API Key / 模型 id 均由你填写</span>
      </div>
      <ProvidersSection />
      <Routing />
      <AgentModels />
      <Policy />
    </div>
  );
}

/** 模型服务: provider list + editor (settings center · 模型服务). */
export function ProvidersSection() {
  const providers = useStore((s) => s.providers);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [sel, setSel] = useState<string | null>(providers[0]?.id ?? null);
  const [draft, setDraft] = useState<ProviderConfig | null>(null);
  useEffect(() => {
    call<Preset[]>('presets').then(setPresets);
  }, []);
  useEffect(() => {
    const p = providers.find((x) => x.id === sel);
    if (p) setDraft(JSON.parse(JSON.stringify(p)));
  }, [sel, providers]);

  const addFromPreset = (pid: string) => {
    const pr = presets.find((p) => p.id === pid);
    if (!pr) return;
    setSel(null);
    setDraft({ id: '', name: pr.name, preset: pr.id, protocol: pr.protocol, baseUrl: pr.baseUrl, models: [], hasKey: false, replayReasoning: !!pr.replayReasoning, enabled: true });
  };

  return (
    <div className="models-layout">
      <div className="card provider-list">
        <h3>模型服务</h3>
        {providers.map((p) => (
          <div key={p.id} className={`list-item ${sel === p.id ? 'on' : ''}`} onClick={() => setSel(p.id)}>
            <b>{p.name}</b> {!p.enabled && <span className="chip chip-sm">停用</span>}
            <div className="muted small">{PROTOCOLS.find((x) => x.id === p.protocol)?.label} · {p.models.length} 个模型 · {p.hasKey ? '🔑 已存 Key' : '无 Key'}</div>
          </div>
        ))}
        <select className="input" value="" onChange={(e) => addFromPreset(e.target.value)} data-testid="add-provider">
          <option value="">＋ 添加模型服务（选择预设）…</option>
          {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {presets.length > 0 && draft && !draft.id && <p className="muted small">{presets.find((p) => p.id === draft.preset)?.hint}</p>}
      </div>
      {draft ? <ProviderEditor key={draft.id || 'new'} draft={draft} setDraft={setDraft as Dispatch<SetStateAction<ProviderConfig>>} onSaved={(id) => setSel(id)} /> : <div className="card muted pad">选择或添加一个模型服务</div>}
    </div>
  );
}

function ProviderEditor({ draft, setDraft, onSaved }: { draft: ProviderConfig; setDraft: Dispatch<SetStateAction<ProviderConfig>>; onSaved: (id: string) => void }) {
  const [key, setKey] = useState('');
  const [testModel, setTestModel] = useState(draft.models[0]?.id ?? '');
  const [testMsg, setTestMsg] = useState<string | null>(null);
  const [testHint, setTestHint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openReasoning, setOpenReasoning] = useState<number | null>(null);
  const [openSampling, setOpenSampling] = useState<number | null>(null);
  const showPrices = draft.showPrices ?? draft.models.some((m) => m.inputPrice > 0 || m.outputPrice > 0 || (m.cachedInputPrice ?? 0) > 0);
  const [probe, setProbe] = useState<ProbeRow[] | null>(null);
  const [detecting, setDetecting] = useState<string | null>(null);
  const savedProviders = useStore((st) => st.providers);
  const saved = savedProviders.find((p) => p.id === draft.id);
  const dirty = !saved || JSON.stringify(saved) !== JSON.stringify(draft);
  const set = (patch: Partial<ProviderConfig>) => setDraft({ ...draft, ...patch });
  const setModel = (i: number, patch: Partial<ModelInfo>) => set({ models: draft.models.map((m, k) => (k === i ? { ...m, ...patch } : m)) });
  const save = async () => {
    if (!draft.baseUrl.trim()) return toast('请填写 base_url', 'warn');
    if (!draft.models.length) return toast('请至少添加一个模型 id', 'warn');
    try {
      const before = new Set((saved?.models ?? []).map((m) => m.id));
      const added = draft.models.map((m) => m.id.trim()).filter((id) => id && !before.has(id));
      const next = await call<ProviderConfig>('upsertProvider', draft, key ? key : undefined);
      setKey('');
      toast('已保存（API Key 已加密存储，不会出现在日志中）', 'success');
      onSaved(next.id);
      // new models get their thinking levels detected once (a handful of tiny requests each)
      if (next.enabled && added.length && added.length <= 5) void detectMany(next.id, added);
      else if (next.enabled && added.length > 5) toast(`新增了 ${added.length} 个模型，可在下方逐个点「检测思考档位」`, 'info');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const putReasoning = (modelId: string, reasoning: ReasoningConfig | undefined) => setDraft((d) => ({ ...d, models: d.models.map((m) => (m.id === modelId ? { ...m, reasoning } : m)) }));
  const detect = async (providerId: string, modelId: string, quiet = false) => {
    setDetecting(modelId);
    try {
      const r = await call<ReasoningDetectResult>('detectReasoning', providerId, modelId);
      if (r.ok) putReasoning(modelId, r.reasoning);
      if (!quiet || !r.ok || !r.reasoning?.detected?.reliable) toast(`${modelId}：${r.message}`, r.ok ? (r.reasoning?.detected?.reliable ? 'success' : 'warn') : 'error');
      return r;
    } catch (e) {
      toast((e as Error).message, 'error');
      return null;
    } finally {
      setDetecting(null);
    }
  };
  const detectMany = async (providerId: string, ids: string[]) => {
    const done: string[] = [];
    for (const id of ids) {
      const r = await detect(providerId, id, true);
      if (r?.ok && r.reasoning?.detected?.reliable) done.push(`${id}：${(r.reasoning.levels.length ? r.reasoning.levels.map(levelLabel).join(' · ') : '不支持思考档位')}`);
    }
    if (done.length) toast(`已检测思考档位 — ${done.join('；')}`, 'success');
  };
  const test = async () => {
    if (!draft.id) return toast('请先保存', 'warn');
    setBusy(true);
    setTestMsg('测试中…');
    setTestHint(null);
    const r = await call<{ ok: boolean; message: string; latencyMs: number; hint?: string }>('testProvider', draft.id, testModel);
    setTestMsg(`${r.ok ? '✅' : '❌'} ${r.message}（${r.latencyMs}ms）`);
    setTestHint(r.hint ?? null);
    setBusy(false);
  };
  const runProbe = async () => {
    if (!draft.id) return toast('请先保存', 'warn');
    setBusy(true);
    setProbe(null);
    try {
      setProbe(await call<ProbeRow[]>('probeProvider', draft.id, testModel));
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const applyProbe = async (row: ProbeRow, noReasoning: boolean) => {
    const next: ProviderConfig = {
      ...draft,
      protocol: row.protocol,
      models: draft.models.map((m) => (m.id === testModel && noReasoning ? { ...m, reasoning: { style: 'none', levels: [], default: '' } } : m)),
    };
    setDraft(next);
    try {
      await call('upsertProvider', next, undefined);
      toast(`已套用：${PROTOCOLS.find((x) => x.id === row.protocol)?.label}${noReasoning ? '（该模型不发送思考参数）' : ''}`, 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const fetchModels = async () => {
    if (!draft.id) return toast('请先保存', 'warn');
    try {
      const ids = await call<string[]>('fetchModels', draft.id);
      const existing = new Set(draft.models.map((m) => m.id));
      set({ models: [...draft.models, ...ids.filter((i) => !existing.has(i)).slice(0, 40).map((id) => ({ id, inputPrice: 0, outputPrice: 0, contextWindow: 128000 }))] });
      toast(`获取到 ${ids.length} 个模型（请保存）`, 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  return (
    <div className="card provider-editor" data-testid="provider-editor">
      <div className="form-grid">
        <label>名称</label>
        <input className="input" value={draft.name} onChange={(e) => set({ name: e.target.value })} />
        <label>协议</label>
        <select className="input" value={draft.protocol} onChange={(e) => set({ protocol: e.target.value as Protocol })}>
          {PROTOCOLS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <label>base_url</label>
        <input className="input" value={draft.baseUrl} placeholder="https://your-endpoint/v1" onChange={(e) => set({ baseUrl: e.target.value })} data-testid="provider-baseurl" />
        <label>API Key</label>
        <input className="input" type="password" value={key} placeholder={draft.hasKey ? '已加密保存（留空则不变）' : '填写你的 API Key（本机模型可留空）'} onChange={(e) => setKey(e.target.value)} autoComplete="off" data-testid="provider-key" />
        <label>选项</label>
        <div className="row-gap">
          <label className="chk small"><input type="checkbox" checked={draft.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> 启用</label>
          <label className="chk small" title="DeepSeek / Kimi 等思考模式在工具调用后需回传 reasoning_content"><input type="checkbox" checked={!!draft.replayReasoning} onChange={(e) => set({ replayReasoning: e.target.checked })} /> 回传思考内容</label>
          {draft.hasKey && <button className="link small" onClick={async () => { await call('upsertProvider', draft, ''); toast('已删除 Key', 'success'); }}>删除已存 Key</button>}
        </div>
        {isLoopbackUrl(draft.baseUrl) && <StopWhenDone value={draft.stopWhenDone} onChange={(v) => set({ stopWhenDone: v })} />}
      </div>
      <div className="models-head">
        <h4>模型 <span className="muted small">{draft.models.length} 个</span></h4>
        <span style={{ flex: 1 }} />
        <label className="chk small" title="价格只用于费用统计与预估；不填按 0 计"><input type="checkbox" checked={showPrices} onChange={(e) => set({ showPrices: e.target.checked })} data-testid="show-prices" /> 填写价格（用于费用统计）</label>
      </div>
      <div className="model-cards" data-testid="model-cards">
        {draft.models.map((m, i) => (
          <div key={i} className={`model-card ${openReasoning === i ? 'on' : ''}`} data-testid="model-card">
            <div className="mc-row">
              <label className="mc-f mc-id"><span>模型 id</span><input className="input" value={m.id} placeholder="模型 id" onChange={(e) => setModel(i, { id: e.target.value })} data-testid="model-id" /></label>
              <label className="mc-f mc-name"><span>显示名</span><input className="input" value={m.label ?? ''} placeholder="可不填" onChange={(e) => setModel(i, { label: e.target.value })} /></label>
              <label className="mc-f mc-ctx"><span>上下文</span><CtxInput value={m.contextWindow} onChange={(v) => setModel(i, { contextWindow: v })} /></label>
              <button className="icon-btn mc-del" title="删除这个模型" onClick={() => set({ models: draft.models.filter((_, k) => k !== i) })}><Icon name="trash" size={12} /></button>
            </div>
            <div className="mc-row mc-think">
              <span className="muted small">思考程度</span>
              <button className="btn sm reasoning-btn" data-testid="reasoning-btn" title="设置该模型的思考档位与参数" onClick={() => setOpenReasoning(openReasoning === i ? null : i)}>{reasoningSummary(m, draft.protocol)} ▾</button>
            </div>
            <div className="mc-row mc-think">
              <span className="muted small">回答参数</span>
              <button className={`btn sm reasoning-btn ${openSampling === i ? 'on' : ''}`} data-testid="sampling-btn" title="Temperature、Top P 等：勾上才发送，不勾用服务默认" onClick={() => setOpenSampling(openSampling === i ? null : i)}>{samplingSummary(m.sampling) || '服务默认'} ▾</button>
            </div>
            {openSampling === i && (
              <div className="mc-sampling" data-testid="model-sampling">
                <SamplingEditor value={m.sampling} protocol={draft.protocol} onChange={(v) => setModel(i, { sampling: v })} inheritedLabel="这里设的对用这个模型的所有Agent生效；某位Agent在「Agent模型与路由」里自己设了的，以Agent的为准。改完点「保存」。" />
              </div>
            )}
            {showPrices && (
              <div className="mc-row mc-price" data-testid="model-prices">
                <span className="muted small">价格（美元 / 百万 tokens）</span>
                <label className="mc-p">输入 <input className="input num" type="number" step="0.01" min={0} value={m.inputPrice} onChange={(e) => setModel(i, { inputPrice: +e.target.value })} /></label>
                <label className="mc-p">输出 <input className="input num" type="number" step="0.01" min={0} value={m.outputPrice} onChange={(e) => setModel(i, { outputPrice: +e.target.value })} /></label>
                <label className="mc-p">缓存 <input className="input num" type="number" step="0.01" min={0} value={m.cachedInputPrice ?? ''} placeholder="同输入" onChange={(e) => setModel(i, { cachedInputPrice: e.target.value === '' ? undefined : +e.target.value })} /></label>
              </div>
            )}
          </div>
        ))}
        {!draft.models.length && <div className="muted small">还没有模型。点「添加模型」或「从服务获取列表」。</div>}
      </div>
      {openReasoning !== null && draft.models[openReasoning] && (
        <div className="card inset reasoning-card">
          <div className="row-gap"><b>思考程度 · {draft.models[openReasoning].id || '（未命名模型）'}</b><span style={{ flex: 1 }} />
            {draft.id && saved?.models.some((m) => m.id === draft.models[openReasoning].id) && <button className="btn sm" disabled={!!detecting} onClick={() => detect(draft.id!, draft.models[openReasoning].id)} data-testid="reasoning-detect-card">{detecting === draft.models[openReasoning].id ? '检测中…' : '检测思考档位'}</button>}<button className="icon-btn" onClick={() => setOpenReasoning(null)}><Icon name="x" size={12} /></button></div>
          <ReasoningEditor key={openReasoning} model={draft.models[openReasoning]} protocol={draft.protocol} onChange={(patch) => setModel(openReasoning, patch)} />
        </div>
      )}
      <div className="row-gap">
        <button className="btn sm" onClick={() => set({ models: [...draft.models, { id: '', inputPrice: 0, outputPrice: 0, contextWindow: 128000 }] })}><Icon name="plus" size={12} /> 添加模型</button>
        <button className="btn sm" onClick={fetchModels}>从服务获取列表</button>
        <span style={{ flex: 1 }} />
        {draft.id && <button className="btn sm danger" onClick={async () => { if (await call<boolean>('confirm', `删除模型服务「${draft.name}」？`)) await call('deleteProvider', draft.id); }}>删除服务</button>}
        <button className="btn primary" onClick={save} data-testid="provider-save">保存</button>
      </div>
      {draft.id && (
        <div className="row-gap test-row">
          <select className="input sm" value={testModel} onChange={(e) => setTestModel(e.target.value)}>{draft.models.map((m) => <option key={m.id}>{m.id}</option>)}</select>
          <button className="btn sm" disabled={busy} onClick={test}>测试连接</button>
          <button className="btn sm" disabled={busy || !!detecting} onClick={() => detect(draft.id!, testModel)} data-testid="reasoning-detect" title="对这个模型逐个试各个思考档位，记下服务真正接受的那几档">{detecting === testModel ? '检测中…' : '检测思考档位'}</button>
          <button className="btn sm" disabled={busy} onClick={runProbe} data-testid="probe-btn" title="用同一 base_url / Key / 模型，分别以 Chat / Responses / Messages 协议、带与不带思考参数各试一次">协议探测</button>
          {dirty && draft.id && <span className="muted small">（有未保存修改，测试使用已保存配置）</span>}
          {testMsg && <span className="small">{testMsg}</span>}
        </div>
      )}
      {testHint && <div className="notice small">💡 {testHint}</div>}
      {probe && (
        <table className="probe-table" data-testid="probe-table">
          <thead><tr><th>协议</th><th>基础请求</th><th>带思考参数</th><th /></tr></thead>
          <tbody>
            {probe.map((r) => (
              <tr key={r.protocol}>
                <td>{PROTOCOLS.find((x) => x.id === r.protocol)?.label}{r.protocol === draft.protocol && <span className="chip chip-sm">当前</span>}</td>
                <td><ProbeCellView c={r.plain} /></td>
                <td><ProbeCellView c={r.reasoning} /></td>
                <td>
                  {r.plain.ok && r.reasoning.ok && <button className="btn sm primary" onClick={() => applyProbe(r, false)}>套用</button>}
                  {r.plain.ok && !r.reasoning.ok && !r.reasoning.skipped && <button className="btn sm" onClick={() => applyProbe(r, true)}>套用（不发思考参数）</button>}
                  {r.plain.ok && r.reasoning.skipped && <button className="btn sm primary" onClick={() => applyProbe(r, false)}>套用</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** 办完关模型 (local services): end the model's processes once the edicts using it are done. */
function StopWhenDone({ value, onChange }: { value: ProviderConfig['stopWhenDone']; onChange: (v: ProviderConfig['stopWhenDone']) => void }) {
  const on = !!value?.enabled;
  const processes = value?.processes ?? [];
  return (
    <>
      <label className="top">办完后</label>
      <div className="stop-when-done" data-testid="stop-when-done">
        <label className="chk small">
          <input type="checkbox" checked={on} onChange={(e) => onChange({ enabled: e.target.checked, processes })} data-testid="stop-when-done-on" /> 任务办完后关掉本地模型
        </label>
        {on && (
          <>
            <textarea className="input" rows={2} value={processes.join('\n')} placeholder={'每行一个，如\nllama-server'} onChange={(e) => onChange({ enabled: true, processes: e.target.value.split('\n') })} data-testid="stop-processes" />
            <div className="muted small">
              每行写一段进程命令里的文字，Edict 会结束命令里带这段文字的进程。没有别的任务在跑、也没有请求在进行时才关。下次用到时，要由本地服务自己再把模型开起来（比如模型切换器）。
            </div>
            {!processes.some((x) => x.trim().length >= 3) && <div className="warn-text small">还没填要结束的进程，这个开关暂时不起作用。</div>}
          </>
        )}
      </div>
    </>
  );
}

function ProbeCellView({ c }: { c: ProbeRow['plain'] }) {
  if (c.skipped) return <span className="skip">— {c.message}</span>;
  return (
    <span title={c.ok ? '' : `${c.hint ?? ''}\n${c.message}`}>
      <span className={c.ok ? 'ok' : 'bad'}>{c.ok ? '✓ 可用' : `✗ ${c.status ?? ''} ${KIND_LABEL[c.kind ?? 'other']}`}</span>
      {c.level && <span className="muted"> · {levelLabel(c.level)}</span>}
      <span className="muted"> · {c.latencyMs}ms</span>
      {!c.ok && <div className="muted small ellipsis" style={{ maxWidth: 280 }}>{c.message}</div>}
    </span>
  );
}

export const KIND_LABEL: Record<string, string> = { auth: 'Key/权限', config: '模型或接入方式不支持', param: '参数不支持', billing: '额度不足', rate: '限流', server: '服务错误', network: '网络', timeout: '超时', other: '错误' };

function reasoningSummary(m: ModelInfo, protocol: Protocol) {
  const cfg = m.reasoning ?? presetFor(m.id, protocol);
  const d = cfg.detected;
  const tag = !m.reasoning ? '推测：' : d ? (d.reliable ? '已检测：' : '未能确认：') : '';
  if (cfg.style === 'none' || !cfg.levels.length) return d?.reliable ? '已检测：不支持' : `${tag}不发送`;
  const av = availableTiers(cfg);
  const def = defaultTier(cfg);
  return `${tag}${TIER_LABEL[av[0]]}→${TIER_LABEL[av[av.length - 1]]} · 默认 ${def ? TIER_LABEL[def] : '—'}`;
}

function ReasoningEditor({ model, protocol, onChange }: { model: ModelInfo; protocol: Protocol; onChange: (p: Partial<ModelInfo>) => void }) {
  const auto = presetFor(model.id, protocol);
  const cfg: ReasoningConfig = model.reasoning ?? auto;
  const [customText, setCustomText] = useState(JSON.stringify(cfg.custom ?? { low: { reasoning_effort: 'low' }, high: { reasoning_effort: 'high' }, ultra: { reasoning_effort: 'high', thinking_budget: 64000 } }, null, 2));
  const [customErr, setCustomErr] = useState<string | null>(null);
  const put = (patch: Partial<ReasoningConfig>) => onChange({ reasoning: { ...cfg, ...patch } });
  const all = cfg.style === 'custom' ? Object.keys(cfg.custom ?? {}).length ? Object.keys(cfg.custom!) : STYLE_LEVELS.custom : STYLE_LEVELS[cfg.style];
  const setStyle = (style: ReasoningStyle) => {
    const levels = style === auto.style ? auto.levels : STYLE_LEVELS[style];
    onChange({ reasoning: { style, levels, default: style === auto.style ? auto.default : levels[Math.floor(levels.length / 2)] ?? '', custom: style === 'custom' ? safeJson(customText) ?? undefined : undefined } });
  };
  const tm = tierMap(cfg);
  const putTier = (t: Tier, l: string) => {
    const next: Partial<Record<string, string>> = { ...tm, [t]: l || undefined };
    if (!l) delete next[t];
    put({ tierMap: next });
  };
  const toggle = (l: string) => {
    const on = cfg.levels.includes(l);
    const levels = all.filter((x) => (x === l ? !on : cfg.levels.includes(x)));
    put({ levels, default: levels.includes(cfg.default) ? cfg.default : levels[Math.floor(levels.length / 2)] ?? '' });
  };
  return (
    <div className="reasoning-editor" data-testid="reasoning-editor">
      <div className="form-grid">
        <label>检测结果</label>
        <div className="small" data-testid="reasoning-detected">
          {!cfg.detected ? <span className="muted">还没检测。档位是按模型名推测的，点右上角「检测思考档位」向服务确认。</span>
            : cfg.detected.reliable ? <span>服务接受：{cfg.detected.accepted.map(levelLabel).join(' · ') || '无'}{cfg.detected.rejected.length ? <span className="muted"> · 拒绝：{cfg.detected.rejected.map(levelLabel).join(' · ')}</span> : null}</span>
            : <span className="warn-text">这个服务不校验思考档位（乱写的档位也被接受），档位无法确认，下面是现在用的档位。</span>}
        </div>
        <label>思考方式</label>
        <div className="row-gap">
          <select className="input" value={cfg.style} onChange={(e) => setStyle(e.target.value as ReasoningStyle)} data-testid="reasoning-style">
            {(Object.keys(STYLE_LABEL) as ReasoningStyle[]).map((k) => <option key={k} value={k}>{STYLE_LABEL[k]}</option>)}
          </select>
          {model.reasoning ? <button className="link small" onClick={() => onChange({ reasoning: undefined })}>恢复自动识别（{STYLE_LABEL[auto.style]}）</button> : <span className="muted small">当前为按模型 id 自动识别</span>}
        </div>
        {cfg.style !== 'none' && (
          <>
            <label>可用档位</label>
            <div className="row-gap">
              {all.map((l) => (
                <label key={l} className="chk small"><input type="checkbox" checked={cfg.levels.includes(l)} onChange={() => toggle(l)} /> {levelLabel(l)}</label>
              ))}
            </div>
            <label>默认档位</label>
            <div className="row-gap">
              <select className="input sm" value={cfg.default} onChange={(e) => put({ default: e.target.value })}>
                {cfg.levels.map((l) => <option key={l} value={l}>{levelLabel(l)}</option>)}
              </select>
            </div>
          </>
        )}
        {cfg.style !== 'none' && cfg.levels.length > 0 && (
          <>
            <label>六档对应</label>
            <div data-testid="tier-map">
              <div className="row-gap">
                {TIERS.map((t) => (
                  <label key={t} className="small">
                    {TIER_LABEL[t]}{' '}
                    <select className="input sm" value={tm[t] ?? ''} onChange={(e) => putTier(t, e.target.value)} data-testid={`tier-${t}`}>
                      <option value="">—（没有）</option>
                      {cfg.levels.map((l) => <option key={l} value={l}>{levelLabel(l)}</option>)}
                    </select>
                  </label>
                ))}
                {cfg.tierMap && <button className="link small" onClick={() => put({ tierMap: undefined })}>恢复自动对应</button>}
              </div>
              <div className="muted small" data-testid="tier-hint">{tierHint(cfg)}{cfg.tierMap ? '（手动设置）' : '（按检测结果自动对应）'}</div>
            </div>
          </>
        )}
        {(cfg.style === 'anthropic-budget' || cfg.style === 'qwen') && (
          <>
            <label>思考预算 tokens</label>
            <div className="row-gap">
              {cfg.levels.filter((l) => l !== 'off').map((l) => (
                <label key={l} className="small">{levelLabel(l)} <input className="input num" type="number" min={512} step={512} value={cfg.budgets?.[l] ?? ''} placeholder="默认" onChange={(e) => put({ budgets: { ...(cfg.budgets ?? {}), [l]: +e.target.value } })} /></label>
              ))}
            </div>
          </>
        )}
        {cfg.style === 'custom' && (
          <>
            <label>每档请求 JSON</label>
            <div>
              <textarea className="input mono" rows={7} value={customText} onChange={(e) => { setCustomText(e.target.value); const j = safeJson(e.target.value); setCustomErr(j ? null : 'JSON 格式错误'); if (j) put({ custom: j, levels: Object.keys(j), default: Object.keys(j).includes(cfg.default) ? cfg.default : Object.keys(j)[0] ?? '' }); }} />
              <div className="muted small">键 = 档位名（可自定义如 ultra），值 = 合并进请求体的字段。档位顺序即滑块从左到右的顺序。{customErr && <b className="danger"> {customErr}</b>}</div>
            </div>
          </>
        )}
        <label>最大输出 tokens</label>
        <div className="row-gap">
          <input className="input num" type="number" min={0} value={model.maxOutputTokens ?? ''} placeholder="不限" onChange={(e) => onChange({ maxOutputTokens: e.target.value ? +e.target.value : undefined })} />
          <span className="muted small">高档位会自动提高 max_tokens，但不超过此上限</span>
        </div>
        <label>看图</label>
        <div className="row-gap">
          <select className="input" value={model.vision === undefined ? '' : model.vision ? 'yes' : 'no'} onChange={(e) => onChange({ vision: e.target.value === '' ? undefined : e.target.value === 'yes' })} data-testid="model-vision">
            <option value="">按模型名推断</option>
            <option value="yes">看得懂图</option>
            <option value="no">不看图</option>
          </select>
          <span className="muted small">看得懂图的模型会收到执事画的图、预览截图等图片；不看图的只收到文字说明</span>
        </div>
      </div>
      <p className="muted small">修改后点「保存」生效。若服务拒绝思考参数，运行时会自动去掉参数重试一次并提示。</p>
    </div>
  );
}

function safeJson(t: string): Record<string, Record<string, unknown>> | null {
  try {
    const j = JSON.parse(t);
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null;
  } catch {
    return null;
  }
}

export function Routing() {
  const s = useStore((st) => st.settings);
  const up = (routing: Settings['routing']) => call('updateSettings', { routing });
  return (
    <section className="card">
      <h3>分级模型路由（Token 经济性）</h3>
      <p className="muted small">规划（规划者）、打回（审查者）与 Solo 使用<b>强模型</b>；分拣、派发、执行、议政发言等粗活使用<b>经济模型</b>。</p>
      <div className="form-grid">
        <label>强模型</label>
        <ModelSelect value={s.routing?.strong} onChange={(r) => up({ ...s.routing, strong: r })} />
        <label>经济模型</label>
        <ModelSelect value={s.routing?.economy} onChange={(r) => up({ ...s.routing, economy: r })} />
      </div>
    </section>
  );
}

export function AgentModels() {
  const s = useStore((st) => st.settings);
  const providers = useStore((st) => st.providers);
  const short = useModelShort();
  const [openAgent, setOpenAgent] = useState<string | null>(null);
  const setSampling = (id: string, v: SamplingParams | undefined) => {
    const next = { ...(s.agentSampling ?? {}) } as Record<string, SamplingParams>;
    if (v) next[id] = v;
    else delete next[id];
    void call('updateSettings', { agentSampling: next });
  };

  return (
    <section className="card">
      <h3>Agent独立模型与思考程度</h3>
      <p className="muted small">只影响内置的三省执行者（改完下一次调用生效）。自己的协同设计在「协同设计」里给每个角色选模型。</p>
      <div className="agent-model-list" data-testid="agent-model-list">
        <div className="agent-model-row head muted small"><span>Agent</span><span>档位</span><span>模型</span><span>思考程度</span><span>回答参数</span></div>
        {AGENTS.map((a) => {
          const route = a.modelClass === 'strong' ? s.routing?.strong : s.routing?.economy;
          const ref = s.agentModels?.[a.id] ?? route;
          const pv = ref ? providers.find((p) => p.id === ref.providerId) : undefined;
          const minfo = pv?.models.find((m) => m.id === ref?.model);
          const own = s.agentSampling?.[a.id];
          return (
            <div key={a.id} className="agent-model-block">
              <div className="agent-model-row" data-testid={`agent-model-${a.id}`}>
                <span className="amr-who"><b>{a.emoji} {a.name}</b><span className="muted small ellipsis">{a.duty}</span></span>
                <span className={`chip chip-sm ${a.modelClass === 'strong' ? 'on' : ''}`}>{a.modelClass === 'strong' ? '强' : '经济'}</span>
                <ModelSelect value={s.agentModels?.[a.id]} allowDefault={`跟随${a.modelClass === 'strong' ? '强' : '经济'}路由（${short(route)}）`} onChange={(r) => call('setAgentModel', a.id, r)} />
                <EffortSelect model={ref} defaultLabel={effortDefaultLabel(a.modelClass)} value={s.agentEffort?.[a.id]} onChange={(v) => call('updateSettings', { agentEffort: { ...(s.agentEffort ?? {}), [a.id]: v } })} />
                <button className={`btn sm amr-smp ${own ? 'on' : ''}`} onClick={() => setOpenAgent(openAgent === a.id ? null : a.id)} title={own ? samplingSummary(own) : '跟随模型的回答参数'} data-testid={`agent-sampling-${a.id}`}>
                  <span className="ellipsis">{own ? samplingSummary(own) : '跟随模型'}</span> ▾
                </button>
              </div>
              {openAgent === a.id && (
                <div className="amr-sampling" data-testid={`agent-sampling-panel-${a.id}`}>
                  <div className="seg sm" role="radiogroup" aria-label="回答参数来源">
                    <button role="radio" aria-checked={!own} className={!own ? 'on' : ''} onClick={() => setSampling(a.id, undefined)} data-testid={`agent-sampling-follow-${a.id}`}>跟随模型</button>
                    <button role="radio" aria-checked={!!own} className={own ? 'on' : ''} onClick={() => !own && setSampling(a.id, { temperature: minfo?.sampling?.temperature ?? 0.7 })} data-testid={`agent-sampling-custom-${a.id}`}>自定义</button>
                    <span className="muted small">{own ? `${a.name}用这里的值，没勾的跟随模型` : `用模型「${ref?.model ?? '未选'}」的设置：${samplingSummary(minfo?.sampling) || '服务默认'}`}</span>
                  </div>
                  {own && <SamplingEditor value={own} protocol={pv?.protocol} inherited={minfo?.sampling} onChange={(v) => setSampling(a.id, v ?? {})} testid={`agent-sampling-editor-${a.id}`} />}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function Policy() {
  const s = useStore((st) => st.settings);
  const [info, setInfo] = useState<{ dataDir: string; encrypted: boolean; permissionLabels: Record<string, string> } | null>(null);
  useEffect(() => {
    call('info').then(setInfo);
  }, []);
  const up = (p: Partial<Settings>) => call('updateSettings', p);
  return (
    <section className="card">
      <h3>运行策略</h3>
      <div className="form-grid">
        <label>权限模式</label>
        <select className="input" value={s.permissionMode} onChange={(e) => up({ permissionMode: e.target.value as PermissionMode })}>
          {Object.entries(info?.permissionLabels ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <label>单旨 Token 预算</label>
        <div className="row-gap">
          {(['solo', 'lite', 'full'] as const).map((t) => (
            <label key={t} className="small">{t} <input className="input num" type="number" value={s.budgets?.[t]} onChange={(e) => up({ budgets: { ...s.budgets, [t]: +e.target.value } })} /></label>
          ))}
        </div>
        <label>单旨费用上限 $</label>
        <input className="input num" type="number" step="0.1" value={s.maxCostUsd} onChange={(e) => up({ maxCostUsd: +e.target.value })} placeholder="0 = 不限" />
        <label>打回上限</label>
        <div className="row-gap">
          <label className="small">Lite <input className="input num" type="number" min={0} value={s.maxRejections?.lite} onChange={(e) => up({ maxRejections: { ...s.maxRejections, lite: +e.target.value } })} /></label>
          <label className="small">Full <input className="input num" type="number" min={0} value={s.maxRejections?.full} onChange={(e) => up({ maxRejections: { ...s.maxRejections, full: +e.target.value } })} /></label>
          <span className="muted small">超限升级为你裁决</span>
        </div>
        <label>审批门</label>
        <div className="row-gap">
          <label className="chk small"><input type="checkbox" checked={s.planGate?.full} onChange={(e) => up({ planGate: { ...s.planGate, full: e.target.checked } })} /> Full：确认计划（可涂改）</label>
          <label className="chk small"><input type="checkbox" checked={s.planGate?.lite} onChange={(e) => up({ planGate: { ...s.planGate, lite: e.target.checked } })} /> Lite：确认计划</label>
          <label className="chk small"><input type="checkbox" checked={s.finalGate} onChange={(e) => up({ finalGate: e.target.checked })} /> 汇报须验收完成</label>
        </div>
        <label>朝堂议政</label>
        <div className="row-gap">
          <label className="chk small"><input type="checkbox" checked={s.debateBeforePlan} onChange={(e) => up({ debateBeforePlan: e.target.checked })} /> 完整三省 默认规划前议政</label>
          <label className="small">轮数 <input className="input num" type="number" min={1} max={5} value={s.debateRounds} onChange={(e) => up({ debateRounds: +e.target.value })} /></label>
        </div>
        <label>执行者并行度</label>
        <input className="input num" type="number" min={1} max={6} value={s.parallelism} onChange={(e) => up({ parallelism: +e.target.value })} />
        <label>压缩阈值基准</label>
        <div className="row-gap"><input className="input num" type="number" value={s.contextWindowTokens} onChange={(e) => up({ contextWindowTokens: +e.target.value })} /><span className="muted small">tokens；超过 60% 时滚动压缩</span></div>
        <label>外观</label>
        <select className="input" value={s.theme} onChange={(e) => up({ theme: e.target.value as Settings['theme'] })}>
          <option value="system">跟随系统</option><option value="dark">深色</option><option value="light">浅色</option>
        </select>
      </div>
      {info && (
        <div className="notice small">
          <b>数据与安全：</b>数据存放于 <code>{info.dataDir}</code>（本地存储不是安全沙箱）。API Key {info.encrypted ? '经系统钥匙串（safeStorage）加密保存' : '⚠ 当前系统不支持 safeStorage 加密，已退化为本地编码存储'}，不会写入日志、审计或导出。外发请求仅发往你配置的模型服务、你添加的新闻源与远程技能链接。
          <button className="link" onClick={() => call('openDataDir')}>打开数据目录</button>
        </div>
      )}
    </section>
  );
}

/** 上下文: shown as 64K / 1M; accepts 65536, 64k, 128K, 1M */
function fmtCtx(n: number) {
  if (n >= 1_000_000 && n % 1_000_000 === 0) return `${n / 1_000_000}M`;
  if (n >= 1_048_576 && n % 1_048_576 === 0) return `${n / 1_048_576}M`;
  if (n % 1000 === 0) return `${n / 1000}K`;
  if (n % 1024 === 0) return `${n / 1024}K`;
  return String(n);
}
export function parseCtx(s: string): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*([kKmM]?)\s*$/.exec(s);
  if (!m) return null;
  const v = +m[1] * (m[2].toLowerCase() === 'm' ? 1_000_000 : m[2].toLowerCase() === 'k' ? 1024 : 1);
  return v > 0 ? Math.round(v) : null;
}
function CtxInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text === null) return;
    const v = parseCtx(text);
    if (v) onChange(v);
    setText(null);
  };
  return <input className="input num" value={text ?? fmtCtx(value)} title={`${value} tokens（可填 65536、64K、1M）`} onFocus={() => setText(String(value))} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} data-testid="model-ctx" />;
}
