import { useMemo } from 'react';
import {
  TEMPLATES,
  batchOfUnit,
  compareStrategies,
  planRework,
  reconcile,
  reworkOrder,
  unitStatusLabel,
  verifyAll,
  type BatchPlan,
  type CopyVerification,
  type ReworkDocument,
  type ReworkOrder,
  type ReworkPlan,
  type SignatureTemplate,
} from './domain';
import { useRework } from './ReworkContext';
import type { ReworkAction } from './reducer';

const STRATEGY_LABEL: Record<'per-copy' | 'combined', string> = {
  'per-copy': '按册专包',
  combined: '同版本合批（A 合批再印 B）',
};

function templateLabel(t: SignatureTemplate): string {
  return `${t} 帖（${TEMPLATES[t].pageStart}–${TEMPLATES[t].pageEnd} 页）`;
}

function statusClass(ok: boolean): string {
  return ok ? 'tag tag--ok' : 'tag tag--bad';
}

/** 返工补印总览：策略对照、串行排程、逐册返工单、整册复验与核对 */
export function ReworkView() {
  const { doc, error, saving, dispatch, reset } = useRework();

  const plan = useMemo(() => planRework(doc), [doc]);
  const comparison = useMemo(() => compareStrategies(doc), [doc]);
  const rec = useMemo(() => reconcile(doc), [doc]);
  const orders = useMemo(
    () => doc.copies.map((c) => reworkOrder(doc, c.copyId, plan)),
    [doc, plan],
  );
  const verifications = useMemo(() => verifyAll(doc), [doc]);

  return (
    <div className="rework">
      <header className="rework__head">
        <div>
          <h2>返工补印 · 按册专包与合批</h2>
          <p className="rework__sub">
            三本同版 16 页册，每册 A/B 两帖；前两本损 A、第三本损 B。补印按册办理，
            每册成品号稳定，一帖任一页坏就整帖换，旧帖隔离后才能装新帖。
          </p>
        </div>
        <div className="rework__head-actions">
          <span className={'tag ' + (saving ? 'tag--warn' : 'tag--ok')}>
            {saving ? '写入中…' : '已自动保存'}
          </span>
          <label className="field field--inline">
            <span>补印版本</span>
            <input
              className="input input--narrow"
              value={doc.reprintVersion}
              onChange={(e) =>
                dispatch({ type: 'setReprintVersion', version: e.target.value })
              }
            />
          </label>
          <button type="button" className="btn btn--small" onClick={reset}>
            重置示例
          </button>
        </div>
      </header>

      {error && (
        <div className="rework-error" role="alert">
          {error}
        </div>
      )}

      <section className="panel">
        <header className="panel__header">
          <h3>分组策略（两路都走补印 → 检验 → 替换 → 整册复验）</h3>
        </header>
        <div className="strategy-toggle">
          {(['per-copy', 'combined'] as const).map((s) => (
            <label
              key={s}
              className={
                'strategy-pick' + (doc.strategy === s ? ' strategy-pick--active' : '')
              }
            >
              <input
                type="radio"
                name="rework-strategy"
                checked={doc.strategy === s}
                onChange={() => dispatch({ type: 'setStrategy', strategy: s })}
              />
              <span>
                <strong>{STRATEGY_LABEL[s]}</strong>
                <em>
                  {s === 'per-copy'
                    ? '绑定直接，但每册重复准备'
                    : '省准备，但要等整批检验、逐一配册'}
                </em>
              </span>
            </label>
          ))}
        </div>

        <table className="compare-table">
          <thead>
            <tr>
              <th>路线</th>
              <th>批数</th>
              <th>准备</th>
              <th>总工时</th>
              <th>首册交付</th>
              <th>用纸</th>
              <th>判定</th>
            </tr>
          </thead>
          <tbody>
            {(['per-copy', 'combined'] as const).map((s) => {
              const p = s === 'per-copy' ? comparison.perCopy : comparison.combined;
              return (
                <tr key={s} className={doc.strategy === s ? 'is-chosen' : ''}>
                  <td>{STRATEGY_LABEL[s]}</td>
                  <td>{p.batches.length}</td>
                  <td>{p.totalSetupMinutes} 分</td>
                  <td>{p.totalMinutes} 分</td>
                  <td>第 {p.firstDeliveryMinute} 分钟</td>
                  <td>{p.totalSheets} 张</td>
                  <td>
                    <span className={statusClass(p.feasible)}>
                      {p.feasible ? '限期内' : '超限'}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="tradeoff-note">
          <strong>取舍：</strong>
          {comparison.note}
        </p>
        <p className="panel__hint">
          交付限期 {doc.params.deadlineMinutes} 分钟；每批准备 {doc.params.setupMinutes}{' '}
          分钟、每张双面纸 {doc.params.minutesPerSheet} 分钟，批次串行。装订与检验即时。
        </p>
      </section>

      <BatchTimeline plan={plan} doc={doc} dispatch={dispatch} />

      <section className="panel">
        <header className="panel__header">
          <h3>逐册返工单（当前欠帖 · 所在补印批 · 已配册）</h3>
        </header>
        <div className="rework-orders">
          {orders.map((order) => (
            <CopyOrderCard
              key={order.copyId}
              order={order}
              doc={doc}
              verification={verifications.find((v) => v.copyId === order.copyId)!}
              dispatch={dispatch}
            />
          ))}
        </div>
      </section>

      <ReconciliationPanel rec={rec} dispatch={dispatch} doc={doc} />

      <AnomalyPanel doc={doc} dispatch={dispatch} />
    </div>
  );
}

function BatchTimeline({
  plan,
  doc,
  dispatch,
}: {
  plan: ReworkPlan;
  doc: ReworkDocument;
  dispatch: (a: ReworkAction) => void;
}) {
  const scale = Math.max(plan.totalMinutes, doc.params.deadlineMinutes, 1);
  const unitById = new Map(doc.units.map((u) => [u.unitId, u]));
  const finishedById = new Map(doc.copies.map((c) => [c.copyId, c.finishedNumber]));

  const batchStep = (batch: BatchPlan) => {
    const units = batch.unitIds
      .map((id) => unitById.get(id))
      .filter((u): u is NonNullable<typeof u> => Boolean(u));
    if (units.length === 0) return { label: '无单元', action: null as null | (() => void) };
    if (units.every((u) => u.allocatedToCopyId)) return { label: '已配册', action: null };
    if (units.every((u) => u.inspected))
      return {
        label: '待配册',
        action: () => dispatch({ type: 'allocateBatch', batchId: batch.batchId }),
      };
    if (units.every((u) => u.produced))
      return {
        label: '待检验',
        action: () => dispatch({ type: 'inspectBatch', batchId: batch.batchId }),
      };
    return {
      label: '待补印',
      action: () => dispatch({ type: 'produceBatch', batchId: batch.batchId }),
    };
  };

  return (
    <section className="panel">
      <header className="panel__header">
        <h3>串行排程（批次串行，逐批准备与补印）</h3>
      </header>
      <div className="timeline">
        <div className="timeline__scale">
          {Array.from({ length: Math.floor(scale / 5) + 1 }, (_, i) => (
            <span key={i} style={{ left: `${((i * 5) / scale) * 100}%` }}>
              {i * 5}
            </span>
          ))}
        </div>
        <div className="timeline__deadline" style={{ left: `${(doc.params.deadlineMinutes / scale) * 100}%` }}>
          限期 {doc.params.deadlineMinutes}
        </div>
        {plan.batches.map((batch) => {
          const step = batchStep(batch);
          const width = ((batch.endMinute - batch.startMinute) / scale) * 100;
          const left = (batch.startMinute / scale) * 100;
          return (
            <div key={batch.batchId} className="timeline__row">
              <div className="timeline__label">
                <strong>{batch.batchId}</strong>
                <span>
                  {batch.template ? `${batch.template} 帖合批` : '按册专包'}
                </span>
              </div>
              <div className="timeline__track">
                <div
                  className={
                    'timeline__bar' +
                    (batch.template ? ' timeline__bar--combined' : ' timeline__bar--percopy')
                  }
                  style={{ left: `${left}%`, width: `${width}%` }}
                  title={`${batch.startMinute}–${batch.endMinute} 分钟`}
                >
                  {batch.startMinute}–{batch.endMinute}′ · {batch.sheetCount} 张
                </div>
              </div>
              <div className="timeline__meta">
                <span>
                  册：
                  {batch.copyIds.map((id) => finishedById.get(id) ?? id).join('、')}
                </span>
                <span>
                  帖：
                  {batch.unitIds
                    .map((id) => unitById.get(id)?.template ?? '?')
                    .join('、')}
                </span>
              </div>
              <div className="timeline__action">
                <span className="tag tag--muted">{step.label}</span>
                {step.action && (
                  <button type="button" className="btn btn--small" onClick={step.action}>
                    推进
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {plan.batches.length === 0 && (
          <p className="panel__hint">当前没有已检出的损坏帖，无需补印。</p>
        )}
      </div>
      <p className="panel__hint">
        首册交付 = 该册所需替换帖全部补印完成的时间；检验、替换后仍须整册复验。
        计划完成时间 {plan.totalMinutes} 分钟
        {plan.feasible ? '，在限期内' : '，已超限期'}。
      </p>
    </section>
  );
}

function CopyOrderCard({
  order,
  doc,
  verification,
  dispatch,
}: {
  order: ReworkOrder;
  doc: ReworkDocument;
  verification: CopyVerification;
  dispatch: (a: ReworkAction) => void;
}) {
  const plan = planRework(doc);
  const unitById = new Map(doc.units.map((u) => [u.unitId, u]));
  return (
    <article
      className={
        'copy-card' + (verification.verified ? ' copy-card--ok' : ' copy-card--pending')
      }
    >
      <header className="copy-card__head">
        <div>
          <strong>{order.finishedNumber}</strong>
          <span className="copy-card__version">版本 {order.version}</span>
          <span className="copy-card__scope">
            书帖范围 {order.scope.join(' + ')}
          </span>
        </div>
        <span className={statusClass(verification.verified)}>
          {verification.verified ? '可交付' : '未完成'}
        </span>
      </header>

      <div className="copy-card__owed">
        <h4>当前欠帖</h4>
        {order.owedSignatures.length === 0 ? (
          <p className="panel__hint">无欠帖。</p>
        ) : (
          <ul className="owed-list">
            {order.owedSignatures.map((o) => {
              const unit = unitById.get(o.unitId)!;
              const batch = batchOfUnit(plan, o.unitId);
              return (
                <li key={o.unitId} className="owed-item">
                  <div>
                    <strong>{templateLabel(o.template)}</strong>
                    <span className="owed-item__status">{unitStatusLabel(unit)}</span>
                    <span className="owed-item__batch">
                      补印批：{batch?.batchId ?? '—'}
                      {batch ? `（${batch.startMinute}–${batch.endMinute}′）` : ''}
                    </span>
                    <span className="owed-item__owner">
                      责任：{o.claimOwner ?? '未认领'}
                    </span>
                  </div>
                  <div className="owed-item__actions">
                    {!o.detected && (
                      <button
                        type="button"
                        className="btn btn--small"
                        onClick={() => dispatch({ type: 'detectUnit', unitId: o.unitId })}
                      >
                        复检登记
                      </button>
                    )}
                    {o.detected && !o.claimOwner && (
                      <>
                        <button
                          type="button"
                          className="btn btn--small"
                          onClick={() =>
                            dispatch({ type: 'claimUnit', unitId: o.unitId, owner: '返工员-甲' })
                          }
                        >
                          认领(甲)
                        </button>
                        <button
                          type="button"
                          className="btn btn--small"
                          onClick={() =>
                            dispatch({ type: 'claimUnit', unitId: o.unitId, owner: '返工员-乙' })
                          }
                        >
                          认领(乙)
                        </button>
                      </>
                    )}
                    {o.detected && !o.quarantineConfirmed && (
                      <button
                        type="button"
                        className="btn btn--small"
                        onClick={() => dispatch({ type: 'confirmQuarantine', unitId: o.unitId })}
                      >
                        确认隔离
                      </button>
                    )}
                    {o.detected && o.quarantineConfirmed && !o.installed && (
                      <button
                        type="button"
                        className="btn btn--small btn--primary"
                        onClick={() => dispatch({ type: 'installUnit', unitId: o.unitId })}
                      >
                        安装替换帖
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn--small"
                      onClick={() => dispatch({ type: 'reportDuplicate', unitId: o.unitId })}
                    >
                      重复报修
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="copy-card__alloc">
        <h4>已配册</h4>
        <ul className="alloc-list">
          {order.allocations.map((a) => (
            <li key={a.unitId}>
              {a.template} 帖替换件 → {a.to ?? '尚未配册'}
            </li>
          ))}
        </ul>
      </div>

      <div className="copy-card__checks">
        <h4>整册复验</h4>
        <ul className="check-list">
          {verification.checks.map((c) => (
            <li key={c.key} className={c.ok ? 'ok' : 'bad'}>
              {c.label}：{c.detail}
            </li>
          ))}
        </ul>
      </div>
    </article>
  );
}

function ReconciliationPanel({
  rec,
  dispatch,
  doc,
}: {
  rec: ReturnType<typeof reconcile>;
  dispatch: (a: ReworkAction) => void;
  doc: ReworkDocument;
}) {
  return (
    <section className="panel">
      <header className="panel__header">
        <h3>核对：未完成量 · 版本 · 责任</h3>
        <button
          type="button"
          className={'btn ' + (rec.canClose ? 'btn--primary' : '')}
          onClick={() => dispatch({ type: 'attemptClose' })}
          disabled={doc.closed}
        >
          {doc.closed ? '已关单' : '申请关单'}
        </button>
      </header>

      <div className="stats-grid stats-grid--rework">
        <div>
          <b>
            {rec.copiesVerified}/{rec.copiesTotal}
          </b>
          <span>合格册</span>
        </div>
        <div>
          <b>{rec.outstandingSignatures}</b>
          <span>未完成欠帖</span>
        </div>
        <div>
          <b>{rec.unclaimedUnits}</b>
          <span>未认领</span>
        </div>
        <div>
          <b>{rec.plannedSheets}</b>
          <span>计划用纸</span>
        </div>
        <div>
          <b>{rec.extraPrintedSheets}</b>
          <span>多印张数</span>
        </div>
        <div>
          <b>{rec.versionIssues}</b>
          <span>版本异常</span>
        </div>
        <div>
          <b>{rec.quarantineIssues}</b>
          <span>隔离异常</span>
        </div>
        <div>
          <b>{rec.allocationIssues}</b>
          <span>配册异常</span>
        </div>
      </div>

      <ul className="recon-messages">
        {rec.messages.map((m) => (
          <li key={m}>{m}</li>
        ))}
      </ul>

      <div className="table-wrap">
        <table className="candidate-table">
          <thead>
            <tr>
              <th>成品号</th>
              <th>帖</th>
              <th>责任</th>
              <th>状态</th>
              <th>重复报修</th>
            </tr>
          </thead>
          <tbody>
            {rec.responsibilities.map((r) => (
              <tr key={r.unitId}>
                <td>{r.finishedNumber}</td>
                <td>{r.template}</td>
                <td>{r.owner ?? '未认领'}</td>
                <td>{r.status}</td>
                <td>{r.duplicateRequests}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className={'close-verdict ' + (rec.canClose ? 'ok' : 'bad')}>
        {doc.closed
          ? '已关单：三册均每页恰好一次、版本许可、旧损帖已隔离。'
          : rec.canClose
            ? '全部册复验通过，可关单。'
            : '尚不能关单：计划数、补印数、多印张数都不算合格实物，须逐册复验通过。'}
      </div>

      {rec.claimConflicts.length > 0 && (
        <div className="audit-box">
          <h4>认领冲突记录</h4>
          <ul>
            {rec.claimConflicts.map((c, i) => (
              <li key={i}>
                {c.copyId} 的 {c.template} 帖：保留 {c.keptOwner}，拒绝 {c.rejectedOwner}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function AnomalyPanel({
  doc,
  dispatch,
}: {
  doc: ReworkDocument;
  dispatch: (a: ReworkAction) => void;
}) {
  const items: Array<{ label: string; description: string; run: () => void }> = [
    {
      label: '模拟部分检出',
      description: '漏检一帖：不计入补印量，但该册留疑似损坏、不能复验',
      run: () => dispatch({ type: 'simulatePartialDetection' }),
    },
    {
      label: '模拟改版混用',
      description: '补印版切到 V2：与成品许可 V1 不一致的新帖无法安装',
      run: () => dispatch({ type: 'simulateVersionMix' }),
    },
    {
      label: '模拟隔离未确认',
      description: '旧损帖未封存就装回本册，复验判不通过',
      run: () => dispatch({ type: 'simulateQuarantineSkip' }),
    },
    {
      label: '模拟一帖误配别册',
      description: '替换帖装错册：本册缺页、别册重页，核对报配册异常',
      run: () => dispatch({ type: 'simulateMisallocation' }),
    },
    {
      label: '多印 2 张想批量关单',
      description: '多印张不计入合格实物，关单仍被拦截',
      run: () => dispatch({ type: 'addExtraSheets', count: 2 }),
    },
  ];
  return (
    <section className="panel anomaly-panel">
      <header className="panel__header">
        <h3>异常与中断模拟</h3>
        <button
          type="button"
          className="btn btn--primary btn--small"
          onClick={() => dispatch({ type: 'runCompliantFlow' })}
        >
          按合规路径推进全部
        </button>
      </header>
      <p className="panel__hint">
        以下按钮制造“中断 / 争领 / 重复请求 / 改版混用 / 隔离未确认”等异常，
        用于核对未完成量、版本与责任；页面下方的核对与复验会据实标出，不会因多印而批量关单。
      </p>
      <div className="anomaly-grid">
        {items.map((it) => (
          <div key={it.label} className="anomaly-card">
            <strong>{it.label}</strong>
            <p>{it.description}</p>
            <button type="button" className="btn btn--small" onClick={it.run}>
              触发
            </button>
          </div>
        ))}
      </div>
      {doc.claimConflicts.length > 0 && (
        <p className="panel__hint">
          已记录 {doc.claimConflicts.length} 次认领冲突：同一帖只保留一个责任人，避免重复补印。
        </p>
      )}
    </section>
  );
}
