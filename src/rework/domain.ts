// 返工补印领域模型（纯函数，无 React / DOM 依赖，可独立测试）
//
// 业务背景（题面）：
// - 装订后才发现少页或污损，返工员要补到“具体那一本、那一帖”。
// - 返工补印按册办理，每册有稳定成品号；原印次固定页内容版本与书帖范围。
// - 质检指出损坏帖：一帖任一页坏就整帖换；旧帖确认隔离后不能再装去别册。
// - 三本同版 16 页册，每册由 8 页 A、B 两帖组成；前两本损 A，第三本损 B。
// - 每 8 页帖两张双面纸；补印每批准备 3 分钟、每纸 1 分钟，批次串行。
// - 示例：装订/检验即时，要求 20 分钟内交完。
//   · 按册专包：三批各 5 分钟共 15，首册第 5 分钟交，绑定直接却重复准备；
//   · 同版本合批：A 合批再印 B，两批 7+5=12，首册第 7 分钟交，省准备却要等整批检验，
//     还要管“一帖仅配一册”。
// - 两路均走补印、检验、替换、整册复验，均用 6 张纸。
// - 计划数不能当作合格实物；只有每册各页恰好一次、版本许可、旧损帖已隔离，才重新可交付。

export type SignatureTemplate = 'A' | 'B';
export type GroupingStrategy = 'per-copy' | 'combined';

/** 帖规格：8 页 / 2 张双面纸；页内容范围由原印次固定 */
export interface TemplateSpec {
  template: SignatureTemplate;
  pageStart: number;
  pageEnd: number;
  /** 每一册该帖需要几张双面纸（8 页 = 2 张） */
  sheetsPerCopy: number;
}

export const TEMPLATES: Record<SignatureTemplate, TemplateSpec> = {
  A: { template: 'A', pageStart: 1, pageEnd: 8, sheetsPerCopy: 2 },
  B: { template: 'B', pageStart: 9, pageEnd: 16, sheetsPerCopy: 2 },
};

export const TEMPLATE_ORDER: SignatureTemplate[] = ['A', 'B'];

/** 一册成品：稳定成品号 + 原印次许可版本 + 书帖范围 */
export interface ReworkCopy {
  copyId: string;
  /** 稳定成品号，返工、重开工程后保持不变 */
  finishedNumber: string;
  /** 原印次固定的内容版本（该册允许的版本） */
  version: string;
  /** 原印次固定的书帖范围 */
  scope: SignatureTemplate[];
  /** 误绑到本册的多余帖（配错册、多印误装等），用于发现重复页 */
  extraBoundTemplates: SignatureTemplate[];
  /** 模拟“只检出部分”后，本册尚未定位的疑似损坏数（0 才可能复验通过） */
  unresolvedSuspects: number;
}

/** 一处损坏帖的返工单元：具体某一册的某一帖 */
export interface ReworkUnit {
  unitId: string;
  copyId: string;
  template: SignatureTemplate;
  /** 质检是否已检出；未检出的损坏不进入补印量，但会使整册无法通过复验 */
  detected: boolean;
  /** 认领该返工单元的返工员（明确责任）；null 表示无人认领 */
  claimOwner: string | null;
  /** 旧损帖是否已确认隔离（隔离后才能装新帖，且旧帖不得再装去别册） */
  quarantineConfirmed: boolean;
  /** 补印批是否已产出替换帖 */
  produced: boolean;
  /** 替换帖是否通过检验 */
  inspected: boolean;
  /** 产出替换帖配给哪一册（一帖仅配一册） */
  allocatedToCopyId: string | null;
  /** 替换帖的内容版本（必须与成品许可版本一致才能安装） */
  replacementVersion: string | null;
  /** 是否已装回本册 */
  installed: boolean;
  /** 重复返工请求次数（同一帖重复报修累加，不重复计入补印量） */
  duplicateRequests: number;
}

export interface ReworkParams {
  /** 每批准备时间（分钟） */
  setupMinutes: number;
  /** 每张双面纸补印时间（分钟） */
  minutesPerSheet: number;
  /** 交付限期（分钟） */
  deadlineMinutes: number;
}

/** 认领冲突审计：两人争领同一帖时，保留先到者并记录冲突 */
export interface ClaimConflict {
  unitId: string;
  copyId: string;
  template: SignatureTemplate;
  keptOwner: string;
  rejectedOwner: string;
  at: number;
}

export const REWORK_DEFAULT_PARAMS: ReworkParams = {
  setupMinutes: 3,
  minutesPerSheet: 1,
  deadlineMinutes: 20,
};

export interface ReworkDocument {
  id: string;
  name: string;
  copies: ReworkCopy[];
  units: ReworkUnit[];
  /** 新印替换帖使用的版本；改版后与成品许可版本不一致即禁止混用 */
  reprintVersion: string;
  /** 演示“多印几张就想批量关单”：多印张数不计入合格实物 */
  extraPrintedSheets: number;
  strategy: GroupingStrategy;
  params: ReworkParams;
  /** 认领冲突审计 */
  claimConflicts: ClaimConflict[];
  /** 全部复验通过后才允许关单 */
  closed: boolean;
  createdAt: number;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// 场景
// ---------------------------------------------------------------------------

interface DamageSpec {
  copyId: string;
  template: SignatureTemplate;
}

const SCENARIO_COPIES: Array<Pick<ReworkCopy, 'copyId' | 'finishedNumber' | 'version'>> = [
  { copyId: 'copy_1', finishedNumber: '成品-1001', version: 'V1' },
  { copyId: 'copy_2', finishedNumber: '成品-1002', version: 'V1' },
  { copyId: 'copy_3', finishedNumber: '成品-1003', version: 'V1' },
];

const SCENARIO_DAMAGES: DamageSpec[] = [
  { copyId: 'copy_1', template: 'A' },
  { copyId: 'copy_2', template: 'A' },
  { copyId: 'copy_3', template: 'B' },
];

export function createReworkDocument(name = '三册返工补印'): ReworkDocument {
  const copies: ReworkCopy[] = SCENARIO_COPIES.map((c) => ({
    ...c,
    scope: ['A', 'B'],
    extraBoundTemplates: [],
    unresolvedSuspects: 0,
  }));
  const units: ReworkUnit[] = SCENARIO_DAMAGES.map((d, i) => ({
    unitId: `unit_${i + 1}`,
    copyId: d.copyId,
    template: d.template,
    detected: true,
    claimOwner: null,
    quarantineConfirmed: false,
    produced: false,
    inspected: false,
    allocatedToCopyId: null,
    replacementVersion: null,
    installed: false,
    duplicateRequests: 0,
  }));
  const now = 1_700_000_000_000; // 固定时间，便于快照/测试稳定
  return {
    id: 'rework_current',
    name,
    copies,
    units,
    reprintVersion: 'V1',
    extraPrintedSheets: 0,
    strategy: 'per-copy',
    params: { ...REWORK_DEFAULT_PARAMS },
    claimConflicts: [],
    closed: false,
    createdAt: now,
    updatedAt: now,
  };
}

// ---------------------------------------------------------------------------
// 补印计划与串行排程
// ---------------------------------------------------------------------------

export interface BatchPlan {
  batchId: string;
  strategy: GroupingStrategy;
  /** 合批时的帖模板；按册专包为 null */
  template: SignatureTemplate | null;
  copyIds: string[];
  unitIds: string[];
  signatureCount: number;
  sheetCount: number;
  setupMinutes: number;
  printMinutes: number;
  startMinute: number;
  endMinute: number;
}

export interface ReworkPlan {
  strategy: GroupingStrategy;
  batches: BatchPlan[];
  totalSheets: number;
  totalSetupMinutes: number;
  totalMinutes: number;
  /** 首册交付分钟（该册所需替换帖全部补印完成即视为可交付） */
  firstDeliveryMinute: number;
  deadlineMinutes: number;
  feasible: boolean;
  violations: string[];
  perCopySheets: Record<string, number>;
}

function unitSheets(unit: ReworkUnit): number {
  return TEMPLATES[unit.template].sheetsPerCopy;
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

/** 按指定策略生成补印批次与串行排程（纯函数） */
export function buildPlan(doc: ReworkDocument, strategy: GroupingStrategy): ReworkPlan {
  const copyIndex = new Map(doc.copies.map((c, i) => [c.copyId, i]));
  // 计划量以“已检出的损坏帖”为口径；未检出不计入补印量
  const units = doc.units.filter((u) => u.detected);
  const unitById = new Map(units.map((u) => [u.unitId, u]));

  interface Group {
    key: string;
    template: SignatureTemplate | null;
    copyIds: string[];
    unitIds: string[];
  }
  let groups: Group[] = [];

  if (strategy === 'per-copy') {
    // 按册专包：一册一批，绑定直接但每册都重复收一次准备
    const byCopy = new Map<string, string[]>();
    units.forEach((u) => {
      const arr = byCopy.get(u.copyId) ?? [];
      arr.push(u.unitId);
      byCopy.set(u.copyId, arr);
    });
    groups = [...byCopy.entries()]
      .sort((a, b) => (copyIndex.get(a[0]) ?? 0) - (copyIndex.get(b[0]) ?? 0))
      .map(([copyId, unitIds]) => ({
        key: `copy:${copyId}`,
        template: null,
        copyIds: [copyId],
        unitIds,
      }));
  } else {
    // 同版本合批：按帖模板合并，省准备但要等整批检验，一帖仅配一册
    const byTemplate = new Map<SignatureTemplate, string[]>();
    units.forEach((u) => {
      const arr = byTemplate.get(u.template) ?? [];
      arr.push(u.unitId);
      byTemplate.set(u.template, arr);
    });
    groups = [...byTemplate.entries()].map(([template, unitIds]) => ({
      key: `tpl:${template}`,
      template,
      copyIds: unique(unitIds.map((id) => unitById.get(id)!.copyId)),
      unitIds,
    }));
    // 张数多者先行（A 合批在前），以便尽早交出首册
    groups.sort((a, b) => {
      const sa = a.unitIds.reduce((n, id) => n + unitSheets(unitById.get(id)!), 0);
      const sb = b.unitIds.reduce((n, id) => n + unitSheets(unitById.get(id)!), 0);
      if (sa !== sb) return sb - sa;
      return (a.template ?? 'A').localeCompare(b.template ?? 'A');
    });
  }

  let cursor = 0;
  let totalSetupMinutes = 0;
  let totalSheets = 0;
  const perCopySheets: Record<string, number> = {};
  doc.copies.forEach((c) => {
    perCopySheets[c.copyId] = 0;
  });

  const batches: BatchPlan[] = groups.map((g, idx) => {
    const sheets = g.unitIds.reduce((n, id) => n + unitSheets(unitById.get(id)!), 0);
    const printMinutes = sheets * doc.params.minutesPerSheet;
    const startMinute = cursor;
    const endMinute = startMinute + doc.params.setupMinutes + printMinutes;
    cursor = endMinute;
    totalSetupMinutes += doc.params.setupMinutes;
    totalSheets += sheets;
    g.unitIds.forEach((id) => {
      const u = unitById.get(id)!;
      perCopySheets[u.copyId] = (perCopySheets[u.copyId] ?? 0) + unitSheets(u);
    });
    return {
      batchId: `batch_${idx + 1}`,
      strategy,
      template: g.template,
      copyIds: g.copyIds,
      unitIds: g.unitIds,
      signatureCount: g.unitIds.length,
      sheetCount: sheets,
      setupMinutes: doc.params.setupMinutes,
      printMinutes,
      startMinute,
      endMinute,
    };
  });

  // 每册所需替换帖全部补印完成的时间；取全部册中最早者作为首册交付时间
  const copyEnd = new Map<string, number>();
  batches.forEach((b) => {
    b.copyIds.forEach((cid) => {
      copyEnd.set(cid, Math.max(copyEnd.get(cid) ?? 0, b.endMinute));
    });
  });
  const firstDeliveryMinute = copyEnd.size > 0 ? Math.min(...copyEnd.values()) : 0;

  const violations: string[] = [];
  if (cursor > doc.params.deadlineMinutes) {
    violations.push(
      `总工时 ${cursor} 分钟超过交付限期 ${doc.params.deadlineMinutes} 分钟`,
    );
  }

  return {
    strategy,
    batches,
    totalSheets,
    totalSetupMinutes,
    totalMinutes: cursor,
    firstDeliveryMinute,
    deadlineMinutes: doc.params.deadlineMinutes,
    feasible: violations.length === 0,
    violations,
    perCopySheets,
  };
}

export function planRework(doc: ReworkDocument): ReworkPlan {
  return buildPlan(doc, doc.strategy);
}

export interface StrategyComparison {
  perCopy: ReworkPlan;
  combined: ReworkPlan;
  note: string;
}

/** 两路分组对照：结果与取舍文字，均用同一套补印/检验/替换/复验流程 */
export function compareStrategies(doc: ReworkDocument): StrategyComparison {
  const perCopy = buildPlan(doc, 'per-copy');
  const combined = buildPlan(doc, 'combined');
  const setupOf = (p: ReworkPlan) =>
    p.batches.reduce((n, b) => n + b.setupMinutes, 0);
  const note =
    `按册专包：${perCopy.batches.length} 批、准备 ${setupOf(perCopy)} 分钟、` +
    `总 ${perCopy.totalMinutes} 分钟、首册第 ${perCopy.firstDeliveryMinute} 分钟交；` +
    `同版本合批：${combined.batches.length} 批、准备 ${setupOf(combined)} 分钟、` +
    `总 ${combined.totalMinutes} 分钟、首册第 ${combined.firstDeliveryMinute} 分钟交。` +
    `两路均为 ${perCopy.totalSheets} 张纸（合批 ${combined.totalSheets} 张）。` +
    `按册专包绑定直接但重复准备；合批省准备却要等整批检验，还要逐一配册，` +
    `保证一帖仅配一册。`;
  return { perCopy, combined, note };
}

/** 某返工单元所在的补印批 */
export function batchOfUnit(plan: ReworkPlan, unitId: string): BatchPlan | null {
  return plan.batches.find((b) => b.unitIds.includes(unitId)) ?? null;
}

// ---------------------------------------------------------------------------
// 整册复验
// ---------------------------------------------------------------------------

export interface CopyCheck {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface CopyVerification {
  copyId: string;
  finishedNumber: string;
  version: string;
  /** 当前欠帖：损坏但尚未装回本册的帖 */
  owedTemplates: SignatureTemplate[];
  /** 当前已装且合格的帖（含未损坏的原帖） */
  installedTemplates: SignatureTemplate[];
  /** 每页出现次数（按已装合格帖统计） */
  pageOccurrences: Record<number, number>;
  missingPages: number[];
  duplicatePages: number[];
  pageOk: boolean;
  versionOk: boolean;
  quarantineOk: boolean;
  allocationOk: boolean;
  inspectionOk: boolean;
  suspectOk: boolean;
  checks: CopyCheck[];
  verified: boolean;
  errors: string[];
}

/**
 * 整册复验：只有同时满足下列条件才算重新可交付——
 * 1. 每册各页恰好一次（损坏帖未装回本册即缺页）；
 * 2. 所有已装帖的版本都在本册许可版本下；
 * 3. 旧损帖已确认隔离（隔离确认后才装有替换帖）；
 * 4. 替换帖已配给本册（一帖仅配一册）；
 * 5. 替换帖通过检验；
 * 6. 无漏检的疑似损坏。
 * 计划数、补印数、多印张数都不作为合格实物。
 */
export function verifyCopy(doc: ReworkDocument, copyId: string): CopyVerification {
  const copy = doc.copies.find((c) => c.copyId === copyId);
  if (!copy) throw new Error(`成品不存在：${copyId}`);
  const units = doc.units.filter((u) => u.copyId === copyId);
  const unitFor = (t: SignatureTemplate) => units.find((u) => u.template === t);

  const installedTemplates = copy.scope.filter((t) => {
    const u = unitFor(t);
    return !u || u.installed;
  });
  const owedTemplates = copy.scope.filter((t) => {
    const u = unitFor(t);
    return Boolean(u && !u.installed);
  });

  // 页覆盖：按已装合格帖 + 误绑多余帖展开页号
  const pageOccurrences: Record<number, number> = {};
  const expectedPages: number[] = [];
  copy.scope.forEach((t) => {
    for (let p = TEMPLATES[t].pageStart; p <= TEMPLATES[t].pageEnd; p += 1) {
      expectedPages.push(p);
      pageOccurrences[p] = pageOccurrences[p] ?? 0;
    }
  });
  installedTemplates.forEach((t) => {
    for (let p = TEMPLATES[t].pageStart; p <= TEMPLATES[t].pageEnd; p += 1) {
      pageOccurrences[p] = (pageOccurrences[p] ?? 0) + 1;
    }
  });
  copy.extraBoundTemplates.forEach((t) => {
    for (let p = TEMPLATES[t].pageStart; p <= TEMPLATES[t].pageEnd; p += 1) {
      pageOccurrences[p] = (pageOccurrences[p] ?? 0) + 1;
    }
  });
  const missingPages = expectedPages.filter((p) => (pageOccurrences[p] ?? 0) === 0);
  const duplicatePages = expectedPages.filter((p) => (pageOccurrences[p] ?? 0) > 1);
  const pageOk =
    missingPages.length === 0 &&
    duplicatePages.length === 0 &&
    installedTemplates.length === copy.scope.length &&
    copy.extraBoundTemplates.length === 0;

  // 版本：已装帖必须都在本册许可版本
  const wrongVersion = units.filter(
    (u) =>
      u.installed &&
      (u.replacementVersion === null || u.replacementVersion !== copy.version),
  );
  const versionOk = wrongVersion.length === 0;

  // 隔离：已装的替换帖，其旧损帖必须已确认隔离
  const unquarantined = units.filter((u) => u.installed && !u.quarantineConfirmed);
  const quarantineOk = unquarantined.length === 0;

  // 配册：已装替换帖必须配给本册
  const misallocated = units.filter(
    (u) => u.installed && u.allocatedToCopyId !== copyId,
  );
  const allocationOk = misallocated.length === 0;

  // 检验：已装替换帖必须检验通过
  const uninspected = units.filter((u) => u.installed && !u.inspected);
  const inspectionOk = uninspected.length === 0;

  const suspectOk = copy.unresolvedSuspects === 0;

  const checks: CopyCheck[] = [
    {
      key: 'page',
      label: '每页恰好一次',
      ok: pageOk,
      detail: pageOk
        ? `页 ${expectedPages[0]}–${expectedPages[expectedPages.length - 1]} 各出现一次`
        : missingPages.length > 0
          ? `缺页：${missingPages.join('、')}`
          : duplicatePages.length > 0
            ? `重复页：${duplicatePages.join('、')}`
            : '书帖范围未装满',
    },
    {
      key: 'version',
      label: '版本许可',
      ok: versionOk,
      detail: versionOk
        ? `全部装回帖版本 ${copy.version}`
        : `版本不符：${wrongVersion.length} 处（许可 ${copy.version}）`,
    },
    {
      key: 'quarantine',
      label: '旧损帖已隔离',
      ok: quarantineOk,
      detail: quarantineOk
        ? '旧损帖均已确认隔离，未再装去别册'
        : `${unquarantined.length} 处旧损帖未确认隔离即装新帖`,
    },
    {
      key: 'allocation',
      label: '替换帖配给本册',
      ok: allocationOk,
      detail: allocationOk
        ? '替换帖一帖仅配本册'
        : `${misallocated.length} 处替换帖未配给本册`,
    },
    {
      key: 'inspection',
      label: '替换帖检验通过',
      ok: inspectionOk,
      detail: inspectionOk ? '全部替换帖已检验' : `${uninspected.length} 处未检验`,
    },
    {
      key: 'suspect',
      label: '无漏检损坏',
      ok: suspectOk,
      detail: suspectOk
        ? '未发现漏检损坏'
        : `仍有 ${copy.unresolvedSuspects} 处疑似损坏未定位`,
    },
  ];

  const errors = checks.filter((c) => !c.ok).map((c) => `${c.label}：${c.detail}`);

  return {
    copyId,
    finishedNumber: copy.finishedNumber,
    version: copy.version,
    owedTemplates,
    installedTemplates,
    pageOccurrences,
    missingPages,
    duplicatePages,
    pageOk,
    versionOk,
    quarantineOk,
    allocationOk,
    inspectionOk,
    suspectOk,
    checks,
    verified: checks.every((c) => c.ok),
    errors,
  };
}

export function verifyAll(doc: ReworkDocument): CopyVerification[] {
  return doc.copies.map((c) => verifyCopy(doc, c.copyId));
}

// ---------------------------------------------------------------------------
// 返工单视图（当前欠帖 / 所在补印批 / 已配册）
// ---------------------------------------------------------------------------

export interface OwedSignature {
  unitId: string;
  template: SignatureTemplate;
  detected: boolean;
  claimOwner: string | null;
  quarantineConfirmed: boolean;
  produced: boolean;
  inspected: boolean;
  installed: boolean;
  batchId: string | null;
}

export interface ReworkOrder {
  copyId: string;
  finishedNumber: string;
  version: string;
  scope: SignatureTemplate[];
  damage: SignatureTemplate[];
  owedSignatures: OwedSignature[];
  /** 当前欠帖所在的补印批（无欠帖则为 null） */
  pendingBatch: BatchPlan | null;
  /** 已配册的去向（成品号），用于核对“一帖仅配一册” */
  allocations: Array<{ unitId: string; template: SignatureTemplate; to: string | null }>;
  verification: CopyVerification;
}

export function reworkOrder(
  doc: ReworkDocument,
  copyId: string,
  plan: ReworkPlan = planRework(doc),
): ReworkOrder {
  const copy = doc.copies.find((c) => c.copyId === copyId);
  if (!copy) throw new Error(`成品不存在：${copyId}`);
  const finishedById = new Map(doc.copies.map((c) => [c.copyId, c.finishedNumber]));
  const units = doc.units.filter((u) => u.copyId === copyId);

  const owedSignatures: OwedSignature[] = units
    .filter((u) => !u.installed)
    .map((u) => ({
      unitId: u.unitId,
      template: u.template,
      detected: u.detected,
      claimOwner: u.claimOwner,
      quarantineConfirmed: u.quarantineConfirmed,
      produced: u.produced,
      inspected: u.inspected,
      installed: u.installed,
      batchId: batchOfUnit(plan, u.unitId)?.batchId ?? null,
    }));

  const pendingBatchIds = unique(
    owedSignatures
      .map((o) => o.batchId)
      .filter((id): id is string => id !== null),
  );
  const pendingBatch =
    pendingBatchIds.length > 0
      ? plan.batches.find((b) => b.batchId === pendingBatchIds[0]) ?? null
      : null;

  return {
    copyId,
    finishedNumber: copy.finishedNumber,
    version: copy.version,
    scope: copy.scope,
    damage: units.map((u) => u.template),
    owedSignatures,
    pendingBatch,
    allocations: units.map((u) => ({
      unitId: u.unitId,
      template: u.template,
      to: u.allocatedToCopyId ? finishedById.get(u.allocatedToCopyId) ?? null : null,
    })),
    verification: verifyCopy(doc, copyId),
  };
}

// ---------------------------------------------------------------------------
// 核对：未完成量、版本、责任
// ---------------------------------------------------------------------------

export interface ResponsibilityRow {
  unitId: string;
  finishedNumber: string;
  template: SignatureTemplate;
  owner: string | null;
  status: string;
  duplicateRequests: number;
}

export interface Reconciliation {
  copiesTotal: number;
  copiesVerified: number;
  unitsTotal: number;
  unitsDetected: number;
  unitsUndetected: number;
  unitsInstalled: number;
  unitsPending: number;
  unclaimedUnits: number;
  claimedUnits: number;
  outstandingSignatures: number;
  plannedSheets: number;
  extraPrintedSheets: number;
  versionIssues: number;
  quarantineIssues: number;
  allocationIssues: number;
  suspectCopies: string[];
  claimConflicts: ClaimConflict[];
  duplicateRequestCount: number;
  responsibilities: ResponsibilityRow[];
  canClose: boolean;
  messages: string[];
}

export function unitStatusLabel(unit: ReworkUnit): string {
  if (unit.installed) return '已装回本册';
  if (!unit.detected) return '未检出（不计补印量）';
  if (!unit.quarantineConfirmed) return '待隔离确认';
  if (!unit.produced) return '待补印';
  if (!unit.inspected) return '待检验';
  if (!unit.allocatedToCopyId) return '待配册';
  return '待安装';
}

export function reconcile(doc: ReworkDocument): Reconciliation {
  const plan = planRework(doc);
  const verifications = verifyAll(doc);
  const finishedById = new Map(doc.copies.map((c) => [c.copyId, c.finishedNumber]));
  const copyById = new Map(doc.copies.map((c) => [c.copyId, c]));

  const unitsDetected = doc.units.filter((u) => u.detected);
  const unitsInstalled = doc.units.filter((u) => u.installed);

  const versionIssues = doc.units.filter((u) => {
    const copy = copyById.get(u.copyId);
    return (
      u.replacementVersion !== null &&
      copy !== undefined &&
      u.replacementVersion !== copy.version
    );
  });
  const quarantineIssues = doc.units.filter(
    (u) => (u.produced || u.installed) && !u.quarantineConfirmed,
  );
  const allocationIssues = doc.units.filter(
    (u) => u.allocatedToCopyId !== null && u.allocatedToCopyId !== u.copyId,
  );

  const responsibilities: ResponsibilityRow[] = doc.units.map((u) => ({
    unitId: u.unitId,
    finishedNumber: finishedById.get(u.copyId) ?? u.copyId,
    template: u.template,
    owner: u.claimOwner,
    status: unitStatusLabel(u),
    duplicateRequests: u.duplicateRequests,
  }));

  const suspectCopies = doc.copies
    .filter((c) => c.unresolvedSuspects > 0)
    .map((c) => c.finishedNumber);

  const unitsPending = doc.units.filter((u) => u.detected && !u.installed).length;
  const unitsUndetected = doc.units.filter((u) => !u.detected).length;
  const unclaimedUnits = doc.units.filter((u) => u.detected && !u.claimOwner).length;
  const claimedUnits = doc.units.filter((u) => u.detected && u.claimOwner).length;
  const copiesVerified = verifications.filter((v) => v.verified).length;

  const canClose =
    verifications.length > 0 &&
    verifications.every((v) => v.verified) &&
    suspectCopies.length === 0 &&
    unitsUndetected === 0 &&
    versionIssues.length === 0 &&
    quarantineIssues.length === 0 &&
    allocationIssues.length === 0;

  const messages: string[] = [];
  messages.push(
    `合格册 ${copiesVerified}/${doc.copies.length}；未安装替换帖 ${unitsPending} 处；` +
      `未检出损坏 ${unitsUndetected} 处。`,
  );
  if (versionIssues.length > 0) {
    messages.push(`版本不一致 ${versionIssues.length} 处，禁止把新帖与旧印次混用。`);
  }
  if (quarantineIssues.length > 0) {
    messages.push(`隔离未确认 ${quarantineIssues.length} 处，旧损帖未封存前不得安装替换帖。`);
  }
  if (allocationIssues.length > 0) {
    messages.push(`配册异常 ${allocationIssues.length} 处，替换帖必须一帖仅配一册。`);
  }
  if (suspectCopies.length > 0) {
    messages.push(`疑似漏检：${suspectCopies.join('、')}，须复检后才能复验。`);
  }
  if (doc.extraPrintedSheets > 0) {
    messages.push(
      `多印 ${doc.extraPrintedSheets} 张纸不计入合格实物，不能让未复验的册批量关单。`,
    );
  }
  if (doc.claimConflicts.length > 0) {
    messages.push(
      `认领冲突 ${doc.claimConflicts.length} 次，已保留先到者，后到者不重复补印。`,
    );
  }
  const duplicateTotal = doc.units.reduce((n, u) => n + u.duplicateRequests, 0);
  if (duplicateTotal > 0) {
    messages.push(
      `重复返工请求 ${duplicateTotal} 次，已并入同一返工单，不重复计入补印量。`,
    );
  }

  return {
    copiesTotal: doc.copies.length,
    copiesVerified,
    unitsTotal: doc.units.length,
    unitsDetected: unitsDetected.length,
    unitsUndetected,
    unitsInstalled: unitsInstalled.length,
    unitsPending,
    unclaimedUnits,
    claimedUnits,
    outstandingSignatures: unitsPending,
    plannedSheets: plan.totalSheets,
    extraPrintedSheets: doc.extraPrintedSheets,
    versionIssues: versionIssues.length,
    quarantineIssues: quarantineIssues.length,
    allocationIssues: allocationIssues.length,
    suspectCopies,
    claimConflicts: doc.claimConflicts,
    duplicateRequestCount: duplicateTotal,
    responsibilities,
    canClose,
    messages,
  };
}
