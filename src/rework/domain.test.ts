import { describe, expect, it } from 'vitest';
import {
  REWORK_DEFAULT_PARAMS,
  TEMPLATES,
  batchOfUnit,
  buildPlan,
  compareStrategies,
  createReworkDocument,
  planRework,
  reconcile,
  reworkOrder,
  unitStatusLabel,
  verifyAll,
  verifyCopy,
  type ReworkDocument,
} from './domain';

describe('场景基线（三册同版 16 页册）', () => {
  it('三册、每册 A/B 两帖、前两本损 A、第三本损 B', () => {
    const doc = createReworkDocument();
    expect(doc.copies).toHaveLength(3);
    doc.copies.forEach((c) => {
      expect(c.finishedNumber).toMatch(/^成品-/);
      expect(c.scope).toEqual(['A', 'B']);
      expect(c.version).toBe('V1');
    });
    const damaged = doc.units.map((u) => `${u.copyId}:${u.template}`);
    expect(damaged).toEqual(['copy_1:A', 'copy_2:A', 'copy_3:B']);
    // 每 8 页帖两张双面纸
    expect(TEMPLATES.A.sheetsPerCopy).toBe(2);
    expect(TEMPLATES.B.sheetsPerCopy).toBe(2);
  });

  it('参数字面与题面一致：准备 3 分钟、每纸 1 分钟、限期 20 分钟', () => {
    expect(REWORK_DEFAULT_PARAMS).toEqual({
      setupMinutes: 3,
      minutesPerSheet: 1,
      deadlineMinutes: 20,
    });
  });
});

describe('补印计划与串行排程', () => {
  it('按册专包：三批各 5 分钟共 15，首册第 5 分钟交付', () => {
    const doc = createReworkDocument();
    const plan = buildPlan(doc, 'per-copy');
    expect(plan.batches).toHaveLength(3);
    plan.batches.forEach((b) => {
      expect(b.sheetCount).toBe(2);
      expect(b.setupMinutes).toBe(3);
      expect(b.printMinutes).toBe(2);
      expect(b.endMinute - b.startMinute).toBe(5);
    });
    // 串行：0-5、5-10、10-15
    expect(plan.batches.map((b) => [b.startMinute, b.endMinute])).toEqual([
      [0, 5],
      [5, 10],
      [10, 15],
    ]);
    expect(plan.totalMinutes).toBe(15);
    expect(plan.firstDeliveryMinute).toBe(5);
    expect(plan.feasible).toBe(true);
  });

  it('同版本合批：A 合批再印 B，两批 7+5=12，首册第 7 分钟交付', () => {
    const doc = createReworkDocument();
    const plan = buildPlan(doc, 'combined');
    expect(plan.batches).toHaveLength(2);
    const [first, second] = plan.batches;
    // A 合批（两册，4 张纸）：3+4=7 分钟
    expect(first.template).toBe('A');
    expect(first.copyIds.sort()).toEqual(['copy_1', 'copy_2']);
    expect(first.sheetCount).toBe(4);
    expect(first.endMinute).toBe(7);
    // B 单册：3+2=5 分钟，7-12
    expect(second.template).toBe('B');
    expect(second.sheetCount).toBe(2);
    expect(second.startMinute).toBe(7);
    expect(second.endMinute).toBe(12);
    expect(plan.totalMinutes).toBe(12);
    expect(plan.firstDeliveryMinute).toBe(7);
    expect(plan.feasible).toBe(true);
  });

  it('两路都用 6 张纸，准备次数不同', () => {
    const doc = createReworkDocument();
    const perCopy = buildPlan(doc, 'per-copy');
    const combined = buildPlan(doc, 'combined');
    expect(perCopy.totalSheets).toBe(6);
    expect(combined.totalSheets).toBe(6);
    expect(perCopy.totalSetupMinutes).toBe(9); // 3 批 × 3
    expect(combined.totalSetupMinutes).toBe(6); // 2 批 × 3
  });

  it('对照说明写出 15 / 12 与首册 5 / 7 分钟', () => {
    const doc = createReworkDocument();
    const { note } = compareStrategies(doc);
    expect(note).toContain('15');
    expect(note).toContain('12');
    expect(note).toContain('第 5 分钟');
    expect(note).toContain('第 7 分钟');
    expect(note).toContain('6 张纸');
  });

  it('每个返工单元能定位到所在补印批', () => {
    const doc = createReworkDocument();
    const plan = planRework(doc);
    doc.units.forEach((u) => {
      const batch = batchOfUnit(plan, u.unitId);
      expect(batch).not.toBeNull();
      expect(batch!.unitIds).toContain(u.unitId);
      expect(batch!.copyIds).toContain(u.copyId);
    });
  });

  it('把准备时间调大即可触发交付限期超限', () => {
    const doc: ReworkDocument = {
      ...createReworkDocument(),
      params: { setupMinutes: 6, minutesPerSheet: 1, deadlineMinutes: 20 },
    };
    // 按册专包：3 批 × (6+2) = 24 分钟 > 20
    const perCopy = buildPlan(doc, 'per-copy');
    expect(perCopy.totalMinutes).toBe(24);
    expect(perCopy.feasible).toBe(false);
    expect(perCopy.violations.join()).toContain('限期');
    // 合批：A(6+4=10) + B(6+2=8) = 18 分钟，仍在限期内
    const combined = buildPlan(doc, 'combined');
    expect(combined.totalMinutes).toBe(18);
    expect(combined.feasible).toBe(true);
  });
});

describe('整册复验：只有装回全部合格帖才可交付', () => {
  it('初始未补印：各册缺损坏帖对应页，均不可交付', () => {
    const doc = createReworkDocument();
    const verifications = verifyAll(doc);
    expect(verifications).toHaveLength(3);
    verifications.forEach((v) => {
      expect(v.verified).toBe(false);
      expect(v.missingPages.length).toBeGreaterThan(0);
      expect(v.owedTemplates.length).toBe(1);
    });
    // 前两册缺 A 帖（1..8 页），第三册缺 B 帖（9..16 页）
    expect(verifications[0].missingPages).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(verifications[2].missingPages).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
  });

  it('计划数与多印张数不改变复验：未安装仍不可交付', () => {
    const doc = createReworkDocument();
    const plan = planRework(doc);
    expect(plan.totalSheets).toBe(6);
    const withExtra = { ...doc, extraPrintedSheets: 3 };
    const rec = reconcile(withExtra);
    expect(rec.canClose).toBe(false);
    expect(rec.messages.join()).toContain('多印');
    const v = verifyCopy(withExtra, 'copy_1');
    expect(v.verified).toBe(false);
  });

  it('每页恰好一次：装回后缺页消失、多绑一帖即判重复', () => {
    const doc = createReworkDocument();
    const unitA = doc.units.find((u) => u.copyId === 'copy_1')!;
    // 正确装回 A 帖，但多绑了一帖 B（配错/多印误装），导致 B 页出现两次
    const tampered: ReworkDocument = {
      ...doc,
      copies: doc.copies.map((c) =>
        c.copyId === 'copy_1'
          ? { ...c, extraBoundTemplates: ['B'] }
          : c,
      ),
      units: doc.units.map((u) =>
        u.copyId === 'copy_1'
          ? {
              ...u,
              detected: true,
              claimOwner: '甲',
              quarantineConfirmed: true,
              produced: true,
              inspected: true,
              allocatedToCopyId: 'copy_1',
              replacementVersion: 'V1',
              installed: true,
            }
          : u,
      ),
    };
    const v = verifyCopy(tampered, 'copy_1');
    expect(v.installedTemplates).toEqual(['A', 'B']);
    // A 正常装回 → 1..8 一次；多绑 B → 9..16 两次
    expect(v.missingPages).toEqual([]);
    expect(v.duplicatePages).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
    expect(v.pageOk).toBe(false);
    expect(v.verified).toBe(false);
    expect(unitA).toBeDefined();
  });

  it('正确装回全部帖时每页恰好一次并通过复验', () => {
    const doc = createReworkDocument();
    const fixed: ReworkDocument = {
      ...doc,
      units: doc.units.map((u) => ({
        ...u,
        claimOwner: '甲',
        quarantineConfirmed: true,
        produced: true,
        inspected: true,
        allocatedToCopyId: u.copyId,
        replacementVersion: 'V1',
        installed: true,
      })),
    };
    const v = verifyCopy(fixed, 'copy_1');
    expect(v.missingPages).toEqual([]);
    expect(v.duplicatePages).toEqual([]);
    expect(v.verified).toBe(true);
    for (let p = 1; p <= 16; p += 1) expect(v.pageOccurrences[p]).toBe(1);
  });

  it('版本许可：替换帖版本与本册不一致则不可交付', () => {
    const doc = createReworkDocument();
    const tampered: ReworkDocument = {
      ...doc,
      units: doc.units.map((u) =>
        u.copyId === 'copy_1'
          ? {
              ...u,
              claimOwner: '甲',
              quarantineConfirmed: true,
              produced: true,
              inspected: true,
              allocatedToCopyId: 'copy_1',
              replacementVersion: 'V2',
              installed: true,
            }
          : u,
      ),
    };
    const v = verifyCopy(tampered, 'copy_1');
    expect(v.versionOk).toBe(false);
    expect(v.verified).toBe(false);
    expect(v.errors.join()).toContain('版本');
  });

  it('旧损帖隔离未确认即装回：隔离检查失败', () => {
    const doc = createReworkDocument();
    const tampered: ReworkDocument = {
      ...doc,
      units: doc.units.map((u) =>
        u.copyId === 'copy_1'
          ? {
              ...u,
              claimOwner: '甲',
              quarantineConfirmed: false,
              produced: true,
              inspected: true,
              allocatedToCopyId: 'copy_1',
              replacementVersion: 'V1',
              installed: true,
            }
          : u,
      ),
    };
    const v = verifyCopy(tampered, 'copy_1');
    expect(v.quarantineOk).toBe(false);
    expect(v.verified).toBe(false);
  });

  it('一帖仅配一册：替换帖配给别册则本册不可交付', () => {
    const doc = createReworkDocument();
    const tampered: ReworkDocument = {
      ...doc,
      units: doc.units.map((u) =>
        u.copyId === 'copy_1'
          ? {
              ...u,
              claimOwner: '甲',
              quarantineConfirmed: true,
              produced: true,
              inspected: true,
              allocatedToCopyId: 'copy_2', // 配给别册
              replacementVersion: 'V1',
              installed: true,
            }
          : u,
      ),
    };
    const v = verifyCopy(tampered, 'copy_1');
    expect(v.allocationOk).toBe(false);
    expect(v.verified).toBe(false);
  });

  it('未检出损坏会使整册无法通过复验', () => {
    const doc = createReworkDocument();
    const tampered: ReworkDocument = {
      ...doc,
      copies: doc.copies.map((c) =>
        c.copyId === 'copy_1' ? { ...c, unresolvedSuspects: 1 } : c,
      ),
    };
    const v = verifyCopy(tampered, 'copy_1');
    expect(v.suspectOk).toBe(false);
    expect(v.verified).toBe(false);
  });
});

describe('返工单视图：当前欠帖、所在补印批、已配册', () => {
  it('初始返工单显示欠帖与补印批，未配册', () => {
    const doc = createReworkDocument();
    const order = reworkOrder(doc, 'copy_1');
    expect(order.finishedNumber).toBe('成品-1001');
    expect(order.owedSignatures.map((o) => o.template)).toEqual(['A']);
    expect(order.pendingBatch).not.toBeNull();
    expect(order.pendingBatch!.template).toBeNull(); // 默认按册专包
    order.allocations.forEach((a) => expect(a.to).toBeNull());
    expect(order.verification.verified).toBe(false);
  });

  it('合批策略下同一批跨两册，但每帖仍只配一册', () => {
    const doc: ReworkDocument = { ...createReworkDocument(), strategy: 'combined' };
    const plan = planRework(doc);
    const aBatch = plan.batches.find((b) => b.template === 'A')!;
    expect(aBatch.copyIds.sort()).toEqual(['copy_1', 'copy_2']);
    expect(aBatch.unitIds).toHaveLength(2);
  });
});

describe('核对：未完成量、版本与责任', () => {
  it('初始不能关单，列出未安装与未认领', () => {
    const doc = createReworkDocument();
    const rec = reconcile(doc);
    expect(rec.canClose).toBe(false);
    expect(rec.outstandingSignatures).toBe(3);
    expect(rec.unclaimedUnits).toBe(3);
    expect(rec.copiesVerified).toBe(0);
    expect(rec.responsibilities).toHaveLength(3);
    rec.responsibilities.forEach((r) => expect(r.owner).toBeNull());
  });

  it('单元状态标签按流程推进', () => {
    const doc = createReworkDocument();
    const u = doc.units[0];
    expect(unitStatusLabel(u)).toBe('待隔离确认');
    expect(unitStatusLabel({ ...u, quarantineConfirmed: true })).toBe('待补印');
    expect(unitStatusLabel({ ...u, quarantineConfirmed: true, produced: true })).toBe(
      '待检验',
    );
    expect(
      unitStatusLabel({ ...u, quarantineConfirmed: true, produced: true, inspected: true }),
    ).toBe('待配册');
    expect(
      unitStatusLabel({
        ...u,
        quarantineConfirmed: true,
        produced: true,
        inspected: true,
        allocatedToCopyId: u.copyId,
      }),
    ).toBe('待安装');
    expect(unitStatusLabel({ ...u, installed: true })).toBe('已装回本册');
  });
});
