import {
  buildPlan,
  createReworkDocument,
  planRework,
  reconcile,
  verifyCopy,
  type ClaimConflict,
  type GroupingStrategy,
  type ReworkDocument,
  type ReworkUnit,
  type SignatureTemplate,
} from './domain';

export type ReworkAction =
  | { type: 'load'; doc: ReworkDocument }
  | { type: 'reset' }
  | { type: 'setStrategy'; strategy: GroupingStrategy }
  | { type: 'setReprintVersion'; version: string }
  /** 认领返工单元：两人争领时保留先到者并记录冲突，不重复补印 */
  | { type: 'claimUnit'; unitId: string; owner: string }
  | { type: 'releaseUnit'; unitId: string }
  /** 重复返工请求：并入同一返工单，只记次数，不增加补印量 */
  | { type: 'reportDuplicate'; unitId: string }
  /** 旧损帖确认隔离 */
  | { type: 'confirmQuarantine'; unitId: string }
  /** 复检后补登记漏检损坏 */
  | { type: 'detectUnit'; unitId: string }
  /** 整批补印产出（替换帖版本取当前新印版本） */
  | { type: 'produceBatch'; batchId: string }
  /** 整批检验：一批产出的替换帖须全批检验通过 */
  | { type: 'inspectBatch'; batchId: string }
  /** 把批次替换帖配给各自损坏册（一帖仅配一册） */
  | { type: 'allocateBatch'; batchId: string }
  /** 安装某一替换帖回本册；版本/隔离/检验/配册任一不满足即拦截 */
  | { type: 'installUnit'; unitId: string }
  /** 一键按合规路径推进（演示/自测用）：隔离→补印→检验→配册→安装 */
  | { type: 'runCompliantFlow' }
  // 异常模拟
  | { type: 'simulatePartialDetection' }
  | { type: 'simulateVersionMix' }
  | { type: 'simulateQuarantineSkip' }
  | { type: 'simulateMisallocation' }
  | { type: 'addExtraSheets'; count: number }
  | { type: 'attemptClose' };

export interface ReworkResult {
  doc: ReworkDocument;
  /** 最近一次被拦截的操作说明（成功则为 null） */
  error: string | null;
}

function touch(doc: ReworkDocument): ReworkDocument {
  return { ...doc, updatedAt: doc.updatedAt + 1 };
}

function patchUnit(
  doc: ReworkDocument,
  unitId: string,
  patch: Partial<ReworkUnit>,
): ReworkDocument {
  return touch({
    ...doc,
    units: doc.units.map((u) => (u.unitId === unitId ? { ...u, ...patch } : u)),
  });
}

function batchUnits(doc: ReworkDocument, batchId: string): ReworkUnit[] {
  const plan = planRework(doc);
  const batch = plan.batches.find((b) => b.batchId === batchId);
  if (!batch) return [];
  return doc.units.filter((u) => batch.unitIds.includes(u.unitId));
}

function uniqueTemplates(list: SignatureTemplate[]): SignatureTemplate[] {
  return [...new Set(list)];
}

function copyVersion(doc: ReworkDocument, copyId: string): string | null {
  return doc.copies.find((c) => c.copyId === copyId)?.version ?? null;
}

const OWNERS = ['返工员-甲', '返工员-乙'];

export function reworkReducer(prev: ReworkResult, action: ReworkAction): ReworkResult {
  const doc = prev.doc;
  switch (action.type) {
    case 'load':
      return { doc: action.doc, error: null };

    case 'reset':
      return { doc: createReworkDocument(), error: null };

    case 'setStrategy':
      return {
        doc: touch({ ...doc, strategy: action.strategy }),
        error: null,
      };

    case 'setReprintVersion':
      return {
        doc: touch({ ...doc, reprintVersion: action.version }),
        error: null,
      };

    case 'claimUnit': {
      const unit = doc.units.find((u) => u.unitId === action.unitId);
      if (!unit) return { doc, error: '返工单元不存在' };
      if (!unit.detected) return { doc, error: '未检出的损坏不能认领补印' };
      if (unit.claimOwner === action.owner) return { doc, error: null };
      if (unit.claimOwner !== null) {
        // 两人争领同帖：保留先到者，记录冲突，不增加补印量
        const conflict: ClaimConflict = {
          unitId: unit.unitId,
          copyId: unit.copyId,
          template: unit.template,
          keptOwner: unit.claimOwner,
          rejectedOwner: action.owner,
          at: doc.updatedAt + 1,
        };
        return {
          doc: touch({ ...doc, claimConflicts: [...doc.claimConflicts, conflict] }),
          error: `该返工单元已由「${unit.claimOwner}」认领，本次认领不生效并已记录冲突。`,
        };
      }
      return {
        doc: patchUnit(doc, unit.unitId, { claimOwner: action.owner }),
        error: null,
      };
    }

    case 'releaseUnit':
      return {
        doc: patchUnit(doc, action.unitId, { claimOwner: null }),
        error: null,
      };

    case 'reportDuplicate': {
      const unit = doc.units.find((u) => u.unitId === action.unitId);
      if (!unit) return { doc, error: '返工单元不存在' };
      return {
        doc: patchUnit(doc, unit.unitId, {
          duplicateRequests: unit.duplicateRequests + 1,
        }),
        error: null,
      };
    }

    case 'confirmQuarantine':
      return {
        doc: patchUnit(doc, action.unitId, { quarantineConfirmed: true }),
        error: null,
      };

    case 'detectUnit': {
      const unit = doc.units.find((u) => u.unitId === action.unitId);
      if (!unit) return { doc, error: '返工单元不存在' };
      const copies = doc.copies.map((c) =>
        c.copyId === unit.copyId
          ? { ...c, unresolvedSuspects: Math.max(0, c.unresolvedSuspects - 1) }
          : c,
      );
      return {
        doc: touch({
          ...doc,
          copies,
          units: doc.units.map((u) =>
            u.unitId === unit.unitId ? { ...u, detected: true } : u,
          ),
        }),
        error: null,
      };
    }

    case 'produceBatch': {
      const units = batchUnits(doc, action.batchId);
      if (units.length === 0) return { doc, error: '补印批不存在或无可补印单元' };
      const blocked = units.filter((u) => !u.detected);
      if (blocked.length > 0) {
        return { doc, error: '批内含未检出损坏，不能计入补印量' };
      }
      const ids = new Set(units.map((u) => u.unitId));
      return {
        doc: touch({
          ...doc,
          units: doc.units.map((u) =>
            ids.has(u.unitId)
              ? { ...u, produced: true, replacementVersion: doc.reprintVersion }
              : u,
          ),
        }),
        error: null,
      };
    }

    case 'inspectBatch': {
      const units = batchUnits(doc, action.batchId);
      if (units.length === 0) return { doc, error: '补印批不存在' };
      if (units.some((u) => !u.produced)) {
        return { doc, error: '整批补印未完成，不能检验' };
      }
      const ids = new Set(units.map((u) => u.unitId));
      return {
        doc: touch({
          ...doc,
          units: doc.units.map((u) =>
            ids.has(u.unitId) ? { ...u, inspected: true } : u,
          ),
        }),
        error: null,
      };
    }

    case 'allocateBatch': {
      const units = batchUnits(doc, action.batchId);
      if (units.length === 0) return { doc, error: '补印批不存在' };
      const notInspected = units.filter((u) => !u.inspected);
      if (notInspected.length > 0) {
        return { doc, error: '替换帖未检验通过，不能配册' };
      }
      // 一帖仅配一册：每张替换帖只配给其损坏册
      const ids = new Set(units.map((u) => u.unitId));
      return {
        doc: touch({
          ...doc,
          units: doc.units.map((u) =>
            ids.has(u.unitId) ? { ...u, allocatedToCopyId: u.copyId } : u,
          ),
        }),
        error: null,
      };
    }

    case 'installUnit': {
      const unit = doc.units.find((u) => u.unitId === action.unitId);
      if (!unit) return { doc, error: '返工单元不存在' };
      const copy = doc.copies.find((c) => c.copyId === unit.copyId);
      if (!copy) return { doc, error: '成品不存在' };
      if (unit.installed) return { doc, error: null };
      if (!unit.claimOwner) {
        return { doc, error: '返工单元无人认领，责任不明确，不能安装' };
      }
      if (!unit.quarantineConfirmed) {
        return { doc, error: '旧损帖尚未确认隔离，不能安装替换帖' };
      }
      if (!unit.produced) return { doc, error: '替换帖尚未补印' };
      if (!unit.inspected) return { doc, error: '替换帖尚未检验通过' };
      if (unit.allocatedToCopyId !== unit.copyId) {
        return { doc, error: '替换帖未配给本册（一帖仅配一册）' };
      }
      if (unit.replacementVersion !== copy.version) {
        return {
          doc,
          error: `替换帖版本 ${unit.replacementVersion ?? '未知'} 与本册许可版本 ${copy.version} 不一致，禁止混用`,
        };
      }
      return {
        doc: patchUnit(doc, unit.unitId, { installed: true }),
        error: null,
      };
    }

    case 'runCompliantFlow': {
      // 严格按当前策略的批次串行推进；任一步被前置条件拦截即停在原处，
      // 由界面复验与核对显示未完成项，绝不“多印几张就批量关单”。
      let next = doc;
      const plan = buildPlan(next, next.strategy);
      for (const batch of plan.batches) {
        const units = next.units.filter((u) => batch.unitIds.includes(u.unitId));
        units.forEach((u) => {
          next = patchUnit(next, u.unitId, { quarantineConfirmed: true });
        });
        next = reworkReducer(
          { doc: next, error: null },
          { type: 'produceBatch', batchId: batch.batchId },
        ).doc;
        next = reworkReducer(
          { doc: next, error: null },
          { type: 'inspectBatch', batchId: batch.batchId },
        ).doc;
        next = reworkReducer(
          { doc: next, error: null },
          { type: 'allocateBatch', batchId: batch.batchId },
        ).doc;
        units.forEach((u) => {
          if (!next.units.find((x) => x.unitId === u.unitId)?.claimOwner) {
            next = patchUnit(next, u.unitId, { claimOwner: OWNERS[0] });
          }
          const result = reworkReducer(
            { doc: next, error: null },
            { type: 'installUnit', unitId: u.unitId },
          );
          next = result.doc;
        });
      }
      const remaining = next.units.filter((u) => u.detected && !u.installed);
      return {
        doc: next,
        error:
          remaining.length > 0
            ? `仍有 ${remaining.length} 处返工单元无法按当前版本/隔离条件安装，已在复验中标出`
            : null,
      };
    }

    case 'simulatePartialDetection': {
      // 模拟检验中断：漏把一帖计入损坏，令该册留下疑似损坏，不能关单
      const target = doc.units.find((u) => u.detected && !u.installed);
      if (!target) return { doc, error: '无可模拟的损坏单元（示例已被检出）' };
      const copies = doc.copies.map((c) =>
        c.copyId === target.copyId
          ? { ...c, unresolvedSuspects: c.unresolvedSuspects + 1 }
          : c,
      );
      const units = doc.units.map((u) =>
        u.unitId === target.unitId ? { ...u, detected: false } : u,
      );
      return {
        doc: touch({ ...doc, copies, units }),
        error: `已模拟漏检：${target.template} 帖未计入补印量，成品仍留有疑似损坏。`,
      };
    }

    case 'simulateVersionMix':
      // 改版后仍用新版本补印，但成品册仍许可旧版本 → 混合安装被拦截
      return {
        doc: touch({ ...doc, reprintVersion: doc.reprintVersion === 'V1' ? 'V2' : 'V1' }),
        error: '已切换补印版本；与成品许可版本不一致的替换帖将无法安装。',
      };

    case 'simulateQuarantineSkip': {
      // 模拟隔离未确认就安装：直接写入一个“已装但未隔离”的异常态供核对发现
      const target = doc.units.find(
        (u) => u.detected && !u.installed && u.quarantineConfirmed,
      );
      if (!target) {
        return {
          doc,
          error: '请先让一个返工单元进入待安装状态再模拟。',
        };
      }
      const copy = doc.copies.find((c) => c.copyId === target.copyId)!;
      return {
        doc: patchUnit(doc, target.unitId, {
          quarantineConfirmed: false,
          produced: true,
          inspected: true,
          allocatedToCopyId: target.copyId,
          replacementVersion: copy.version,
          installed: true,
        }),
        error: '已模拟：旧损帖未确认隔离即装回本册，复验应判不通过。',
      };
    }

    case 'simulateMisallocation': {
      // 模拟一帖误配别册：本册缺页、别册重页，均不能复验
      const target = doc.units.find((u) => u.detected && !u.installed);
      if (!target) return { doc, error: '无可模拟的损坏单元' };
      // 选择另一册中该帖完好（未被质检列为损坏）的成品，误配后真正造成重复页
      const other = doc.copies.find(
        (c) =>
          c.copyId !== target.copyId &&
          c.scope.includes(target.template) &&
          !doc.units.some(
            (u) =>
              u.copyId === c.copyId &&
              u.template === target.template &&
              u.detected,
          ),
      );
      if (!other) return { doc, error: '没有可误配的另一册' };
      const copies = doc.copies.map((c) =>
        c.copyId === other.copyId
          ? {
              ...c,
              extraBoundTemplates: uniqueTemplates([
                ...c.extraBoundTemplates,
                target.template,
              ]),
            }
          : c,
      );
      return {
        doc: touch({
          ...doc,
          copies,
          units: doc.units.map((u) =>
            u.unitId === target.unitId
              ? {
                  ...u,
                  produced: true,
                  inspected: true,
                  allocatedToCopyId: other.copyId,
                  installed: true,
                  replacementVersion: copyVersion(doc, other.copyId),
                }
              : u,
          ),
        }),
        error: `已模拟：${target.template} 帖替换件配给并装到 ${other.finishedNumber}，本册缺页、别册重页。`,
      };
    }

    case 'addExtraSheets':
      return {
        doc: touch({
          ...doc,
          extraPrintedSheets: doc.extraPrintedSheets + Math.max(0, action.count),
        }),
        error: null,
      };

    case 'attemptClose': {
      const rec = reconcile(doc);
      if (!rec.canClose) {
        return {
          doc,
          error: `不能关单：${rec.messages.join('；')}`,
        };
      }
      return { doc: touch({ ...doc, closed: true }), error: null };
    }

    default:
      return prev;
  }
}

/** 供 UI 展示：当前策略下每册的复验结论 */
export function copyVerification(doc: ReworkDocument, copyId: string) {
  return verifyCopy(doc, copyId);
}
