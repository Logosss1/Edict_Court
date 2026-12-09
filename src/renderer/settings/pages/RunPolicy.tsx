// 运行策略: budgets, 打回 limits, approval gates, 朝堂议政, parallelism and the compression base.
// (Permission mode lives on 权限与审批, the theme on 外观与通知.)
import { useStore, openSettings } from '../../store';
import { call } from '../../api';
import { fmtTokens } from '../../common/format';
import type { Settings, Tier } from '../../../shared/types';
import { Page, Row, Sec, Toggle } from '../ui';
import { NumField } from './numField';
import './runPolicy.css';

const TIERS: { id: Tier; label: string; desc: string }[] = [
  { id: 'solo', label: 'Solo', desc: '单人 Agent一人' },
  { id: 'lite', label: '制衡', desc: '简化三省' },
  { id: 'full', label: '完整三省', desc: '完整三省执行者' },
];

export function RunPolicyPage() {
  const s = useStore((st) => st.settings);
  const up = (p: Partial<Settings>) => call('updateSettings', p);
  const budgets = s.budgets ?? { solo: 0, lite: 0, full: 0 };
  const rc = { ...{ lite: true, full: true, maxSupplement: 1 }, ...s.requirementCheck };
  return (
    <Page icon="zap" title="运行策略" lead="每个任务花多少、走几道审批、几位Agent同时开工。预算和打回上限在开始时定下，其余改动立即生效。" testid="settings-runtime">
      <div className="runp">
        <Sec title="预算" note="· 用到上限时任务会停下，等你决定是否追加；填 0 = 不限，跑完为止">
          <div className="runp-tiers">
            {TIERS.map((t) => (
              <div key={t.id} className="runp-tier">
                <div className="runp-tier-h"><b>{t.label}</b><span className="muted">{t.desc}</span></div>
                <NumField value={budgets[t.id]} min={0} step={10000} width={110} unit="tokens" label={`${t.label} 单旨 Token 预算`} testid={`budget-${t.id}`} onCommit={(v) => void up({ budgets: { ...budgets, [t.id]: v } })} />
                <div className="runp-tier-s">{budgets[t.id] ? `约 ${fmtTokens(budgets[t.id])}` : '不限'}</div>
              </div>
            ))}
          </div>
          <Row label="单旨费用上限" desc="按模型单价估算的美元费用；0 = 不限">
            <span className="runp-usd">$</span>
            <NumField value={s.maxCostUsd} min={0} step={0.1} label="单旨费用上限（美元）" testid="max-cost" onCommit={(v) => void up({ maxCostUsd: v })} />
          </Row>
        </Sec>

        <Sec title="审查者打回" note="· 审查者打回方案或成果的次数上限，超过就升级为你裁决">
          <Row label="制衡 打回上限" desc="简化三省：审查者只审方案（默认 1 次）">
            <NumField value={s.maxRejections?.lite} min={0} max={10} unit="次" label="制衡 打回上限" testid="max-rej-lite" onCommit={(v) => void up({ maxRejections: { ...s.maxRejections, lite: v } })} />
          </Row>
          <Row label="完整三省 打回上限" desc="完整三省执行者：方案要过审查者；关了需求对照时，成果也要再过审查者（默认 3 次）">
            <NumField value={s.maxRejections?.full} min={0} max={10} unit="次" label="完整三省 打回上限" testid="max-rej-full" onCommit={(v) => void up({ maxRejections: { ...s.maxRejections, full: v } })} />
          </Row>
        </Sec>

        <Sec title="审批门" note="· 任务在哪些关口停下来等你验收">
          <Row label="完整三省：确认计划" desc="规划者方案过了审查者后先呈给你，可以朱笔涂改再批准。默认关：问答纪要你已经准过，审查者也审过，不必再过一道">
            <Toggle on={!!s.planGate?.full} onChange={(v) => void up({ planGate: { ...s.planGate, full: v } })} label="完整三省 确认计划" testid="plan-gate-full" />
          </Row>
          <Row label="制衡：确认计划" desc="简化三省也先给你过目方案；关掉则审查者批准后直接开工">
            <Toggle on={!!s.planGate?.lite} onChange={(v) => void up({ planGate: { ...s.planGate, lite: v } })} label="制衡 确认计划" testid="plan-gate-lite" />
          </Row>
          <Row label="汇报须验收完成" desc="分派者汇报后由你确认才完成；关掉则汇报后自动完成">
            <Toggle on={!!s.finalGate} onChange={(v) => void up({ finalGate: v })} label="汇报须验收完成" testid="final-gate" />
          </Row>
        </Sec>

        <Sec title="需求对照" note="· 规划者先写需求说明，执行者做完后审查者逐条检查，满足的要有证据">
          <Row label="完整三省：需求说明与对照检查" desc="规划时列出目标、不做的事和逐条验收标准；执行完对照检查，没做到的交回原部补办">
            <Toggle on={s.requirementCheck?.full !== false} onChange={(v) => void up({ requirementCheck: { ...rc, full: v } })} label="完整三省 需求说明与对照检查" testid="req-check-full" />
          </Row>
          <Row label="制衡：需求说明与对照检查" desc="多一次规划内容和一次检查，会多花一些 token">
            <Toggle on={s.requirementCheck?.lite !== false} onChange={(v) => void up({ requirementCheck: { ...rc, lite: v } })} label="制衡 需求说明与对照检查" testid="req-check-lite" />
          </Row>
          <Row label="补办轮数" desc="检查出没做到的需求，最多交回补办几轮（0–3）；补完仍没做到的，验收时标为成果存疑">
            <NumField value={rc.maxSupplement} min={0} max={3} unit="轮" label="补办轮数" testid="req-check-rounds" onCommit={(v) => void up({ requirementCheck: { ...rc, maxSupplement: v } })} />
          </Row>
        </Sec>

        <Sec title="规划前讨论">
          <Row label="完整三省 默认规划前讨论" desc="规划者动笔前，相关Agent先在朝堂议几轮，结论交给规划者；开始时也可以单独勾选">
            <Toggle on={!!s.debateBeforePlan} onChange={(v) => void up({ debateBeforePlan: v })} label="完整三省 默认规划前讨论" testid="debate-before-plan" />
          </Row>
          <Row label="讨论轮数" desc="每位Agent每轮发言一次，1–5 轮">
            <NumField value={s.debateRounds} min={1} max={5} unit="轮" label="讨论轮数" testid="debate-rounds" onCommit={(v) => void up({ debateRounds: v })} />
          </Row>
        </Sec>

        <Sec title="执行">
          <Row label="执行者并行度" desc="没有依赖关系的子任务最多几个同时开工（1–6）；同一个任务里同一时刻只有一个在写文件">
            <NumField value={s.parallelism} min={1} max={6} label="执行者并行度" testid="parallelism" onCommit={(v) => void up({ parallelism: v })} />
          </Row>
          <Row label="压缩阈值基准" desc={<>上下文超过它（与模型窗口取小者）的 60% 时，滚动压缩较早的对话；当前最晚约 {fmtTokens(Math.round((s.contextWindowTokens ?? 0) * 0.6))} 触发</>}>
            <NumField value={s.contextWindowTokens} min={8000} step={1000} width={96} unit="tokens" label="压缩阈值基准（tokens）" testid="context-window" onCommit={(v) => void up({ contextWindowTokens: v })} />
          </Row>
        </Sec>

        <div className="runp-moved">
          权限模式在 <button className="link" onClick={() => openSettings('permissions')}>权限与审批</button>，主题在 <button className="link" onClick={() => openSettings('appearance')}>外观与通知</button>。
        </div>
      </div>
    </Page>
  );
}
