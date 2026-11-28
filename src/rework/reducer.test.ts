import { describe, expect, it } from 'vitest';
import { createReworkDocument, planRework, reconcile, verifyAll } from './domain';
import { reworkReducer, type ReworkResult } from './reducer';

function fresh(): ReworkResult {
  return { doc: createReworkDocument(), error: null };
}

function run(state: ReworkResult, ...actions: Parameters<typeof reworkReducer>[1][]): ReworkResult {
  return actions.reduce((acc, action) => reworkReducer(acc, action), state);
}

describe('返工 reducer：策略与分批', () => {
  it('切换策略不改变返工单元，只改变分批与工时', () => {
    const state = fresh();
    const next = reworkReducer(state, { type: 'setStrategy', strategy: 'combined' });
    expect(next.doc.strategy).toBe('combined');
    expect(next.doc.units).toEqual(state.doc.units);
    const plan = planRework(next.doc);
    expect(plan.batches).toHaveLength(2);
    expect(plan.totalMinutes).toBe(12);
  });
});

describe('两人争领同帖', () => {
  it('先到者保留，后到者被记录为冲突，不重复补印', () => {
    let state = fresh();
    state = reworkReducer(state, { type: 'claimUnit', unitId: 'unit_1', owner: '返工员-甲' });
    expect(state.doc.units.find((u) => u.unitId === 'unit_1')!.claimOwner).toBe('返工员-甲');

    const conflict = reworkReducer(state, {
      type: 'claimUnit',
      unitId: 'unit_1',
      owner: '返工员-乙',
    });
    expect(conflict.error).toContain('已由');
    const unit = conflict.doc.units.find((u) => u.unitId === 'unit_1')!;
    expect(unit.claimOwner).toBe('返工员-甲');
    expect(conflict.doc.claimConflicts).toHaveLength(1);
    expect(conflict.doc.claimConflicts[0].rejectedOwner).toBe('返工员-乙');
    // 仍只算一次补印量
    expect(planRework(conflict.doc).batches.reduce((n, b) => n + b.unitIds.length, 0)).toBe(3);
  });

  it('同一人重复认领不产生冲突', () => {
    let state = fresh();
    state = reworkReducer(state, { type: 'claimUnit', unitId: 'unit_1', owner: '甲' });
    state = reworkReducer(state, { type: 'claimUnit', unitId: 'unit_1', owner: '甲' });
    expect(state.doc.claimConflicts).toHaveLength(0);
  });
});

describe('重复返工请求', () => {
  it('同一帖重复报修只记次数，不增加补印量', () => {
    let state = fresh();
    const sheetsBefore = planRework(state.doc).totalSheets;
    state = reworkReducer(state, { type: 'reportDuplicate', unitId: 'unit_1' });
    state = reworkReducer(state, { type: 'reportDuplicate', unitId: 'unit_1' });
    expect(state.doc.units.find((u) => u.unitId === 'unit_1')!.duplicateRequests).toBe(2);
    expect(planRework(state.doc).totalSheets).toBe(sheetsBefore);
    const rec = reconcile(state.doc);
    expect(rec.duplicateRequestCount).toBe(2);
    expect(rec.canClose).toBe(false);
  });
});

describe('异常：部分检出 / 隔离未确认 / 改版混用 / 误配', () => {
  it('模拟漏检后该册无法复验，补登记检出的单元可恢复', () => {
    let state = fresh();
    state = reworkReducer(state, { type: 'simulatePartialDetection' });
    const copy = state.doc.copies.find((c) => c.unresolvedSuspects > 0)!;
    const v = verifyAll(state.doc).find((x) => x.copyId === copy.copyId)!;
    expect(v.verified).toBe(false);
    expect(v.suspectOk).toBe(false);
    const rec = reconcile(state.doc);
    expect(rec.unitsUndetected).toBe(1);
    expect(rec.canClose).toBe(false);

    const unit = state.doc.units.find((u) => !u.detected)!;
    state = reworkReducer(state, { type: 'detectUnit', unitId: unit.unitId });
    expect(state.doc.copies.find((c) => c.copyId === copy.copyId)!.unresolvedSuspects).toBe(0);
  });

  it('隔离未确认时不能安装替换帖', () => {
    let state = fresh();
    state = run(
      state,
      { type: 'claimUnit', unitId: 'unit_1', owner: '甲' },
      { type: 'produceBatch', batchId: 'batch_1' },
      { type: 'inspectBatch', batchId: 'batch_1' },
      { type: 'allocateBatch', batchId: 'batch_1' },
    );
    const blocked = reworkReducer(state, { type: 'installUnit', unitId: 'unit_1' });
    expect(blocked.error).toContain('隔离');
    expect(blocked.doc.units.find((u) => u.unitId === 'unit_1')!.installed).toBe(false);
  });

  it('改版后补印的新帖与本册旧资版不一致，安装被拦截', () => {
    let state = fresh();
    state = run(
      state,
      { type: 'claimUnit', unitId: 'unit_1', owner: '甲' },
      { type: 'confirmQuarantine', unitId: 'unit_1' },
      { type: 'setReprintVersion', version: 'V2' },
      { type: 'produceBatch', batchId: 'batch_1' },
      { type: 'inspectBatch', batchId: 'batch_1' },
      { type: 'allocateBatch', batchId: 'batch_1' },
    );
    const blocked = reworkReducer(state, { type: 'installUnit', unitId: 'unit_1' });
    expect(blocked.error).toContain('版本');
    expect(blocked.doc.units.find((u) => u.unitId === 'unit_1')!.installed).toBe(false);
    const rec = reconcile(blocked.doc);
    expect(rec.versionIssues).toBeGreaterThan(0);
  });

  it('模拟隔离未确认即装回：核对能发现隔离问题', () => {
    let state = fresh();
    state = run(
      state,
      { type: 'claimUnit', unitId: 'unit_1', owner: '甲' },
      { type: 'confirmQuarantine', unitId: 'unit_1' },
      { type: 'produceBatch', batchId: 'batch_1' },
      { type: 'inspectBatch', batchId: 'batch_1' },
      { type: 'allocateBatch', batchId: 'batch_1' },
    );
    state = reworkReducer(state, { type: 'simulateQuarantineSkip' });
    const rec = reconcile(state.doc);
    expect(rec.quarantineIssues).toBe(1);
    expect(rec.canClose).toBe(false);
  });

  it('模拟一帖误配别册：配册异常被核对发现，本册缺页、别册重页', () => {
    let state = fresh();
    state = reworkReducer(state, { type: 'simulateMisallocation' });
    const unit = state.doc.units.find(
      (u) => u.allocatedToCopyId && u.allocatedToCopyId !== u.copyId,
    );
    expect(unit).toBeDefined();
    const rec = reconcile(state.doc);
    expect(rec.allocationIssues).toBe(1);
    expect(rec.canClose).toBe(false);
    // 误装册出现重复页
    const wrongCopy = state.doc.copies.find((c) => c.extraBoundTemplates.length > 0)!;
    const v = verifyAll(state.doc).find((x) => x.copyId === wrongCopy.copyId)!;
    expect(v.duplicatePages.length).toBeGreaterThan(0);
  });
});

describe('合规路径与关单', () => {
  it('按合规路径推进全部安装后三册复验通过、可关单', () => {
    let state = fresh();
    state = run(
      state,
      { type: 'claimUnit', unitId: 'unit_1', owner: '甲' },
      { type: 'claimUnit', unitId: 'unit_2', owner: '甲' },
      { type: 'claimUnit', unitId: 'unit_3', owner: '乙' },
      { type: 'runCompliantFlow' },
      { type: 'attemptClose' },
    );
    expect(state.error).toBeNull();
    expect(state.doc.closed).toBe(true);
    const verifications = verifyAll(state.doc);
    verifications.forEach((v) => expect(v.verified).toBe(true));
    // 每册各页恰好一次（1..16 各一次）
    verifications.forEach((v) => {
      for (let p = 1; p <= 16; p += 1) expect(v.pageOccurrences[p]).toBe(1);
    });
  });

  it('未复验通过就关单会被拦截，多印也不放行', () => {
    let state = fresh();
    state = reworkReducer(state, { type: 'addExtraSheets', count: 2 });
    const blocked = reworkReducer(state, { type: 'attemptClose' });
    expect(blocked.doc.closed).toBe(false);
    expect(blocked.error).toContain('不能关单');
  });

  it('合批策略同样能走完整流程并通过复验', () => {
    let state = fresh();
    state = run(
      state,
      { type: 'setStrategy', strategy: 'combined' },
      { type: 'runCompliantFlow' },
    );
    expect(verifyAll(state.doc).every((v) => v.verified)).toBe(true);
    expect(state.doc.units.every((u) => u.installed)).toBe(true);
  });

  it('未认领的返工单元不能安装（责任需明确）', () => {
    let state = fresh();
    state = run(
      state,
      { type: 'confirmQuarantine', unitId: 'unit_1' },
      { type: 'produceBatch', batchId: 'batch_1' },
      { type: 'inspectBatch', batchId: 'batch_1' },
      { type: 'allocateBatch', batchId: 'batch_1' },
      { type: 'installUnit', unitId: 'unit_1' },
    );
    expect(state.error).toContain('认领');
  });
});
