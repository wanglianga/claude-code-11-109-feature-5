import { computeFingerprint } from '../domain/fingerprint';
import { createPlan } from '../domain/planner';
import type {
  LogicPage,
  PlanStrategy,
  ProjectDocument,
  ProofStatus,
} from '../domain/types';
import { validatePlan } from '../domain/validate';
import { createBlankPage, createId } from '../db/project';

export type ProjectAction =
  | { type: 'load'; doc: ProjectDocument }
  | { type: 'replace'; doc: ProjectDocument }
  | { type: 'rename'; name: string }
  | { type: 'addPage' }
  | { type: 'deletePage'; pageId: string }
  | { type: 'updatePage'; pageId: string; patch: Partial<Pick<LogicPage, 'title' | 'body'>> }
  | { type: 'movePage'; fromIndex: number; toIndex: number }
  | { type: 'setCopies'; copies: number }
  | { type: 'setBlankLimit'; blankLimit: number }
  | { type: 'setTimeLimit'; timeLimit: number | null }
  | { type: 'setStrategy'; strategy: PlanStrategy }
  | { type: 'confirmProof' }
  | { type: 'clearRecoveryFlag' };

export interface ReducerResult {
  doc: ProjectDocument;
  /** confirmProof 被拦截时的错误信息 */
  confirmError: string | null;
}

function pagesInOrder(doc: ProjectDocument): LogicPage[] {
  const byId = new Map(doc.pages.map((p) => [p.id, p]));
  return doc.pageOrder.map((id) => byId.get(id)!).filter(Boolean);
}

/** 重新派生计划；任何影响拼版的变更都走这里，保证计划始终由真实页映射算出 */
function withReplan(base: ProjectDocument): ProjectDocument {
  const plan = createPlan({
    pageOrder: base.pageOrder,
    copies: base.copies,
    blankLimit: base.blankLimit,
    timeLimit: base.timeLimit,
    strategy: base.strategy,
  });
  return { ...base, plan };
}

/**
 * 内容/参数变更后的统一收口：
 * - 重新生成计划
 * - 已定稿的校样一律转「待重审」，旧快照保留（旧文件仍对应旧内容）
 * - contentVersion 递增
 */
function applyContentChange(base: ProjectDocument, patch: Partial<ProjectDocument>): ProjectDocument {
  const next: ProjectDocument = {
    ...base,
    ...patch,
    updatedAt: Date.now(),
    contentVersion: base.contentVersion + 1,
  };
  if (base.proofStatus === 'confirmed') {
    next.proofStatus = 'pending-review';
  }
  return withReplan(next);
}

export function projectReducer(prev: ReducerResult, action: ProjectAction): ReducerResult {
  switch (action.type) {
    case 'load':
    case 'replace':
      return { doc: withReplan(action.doc), confirmError: null };

    case 'rename':
      return {
        doc: { ...prev.doc, name: action.name, updatedAt: Date.now() },
        confirmError: null,
      };

    case 'addPage': {
      const page = createBlankPage(prev.doc.pages.length + 1);
      const doc = applyContentChange(prev.doc, {
        pages: [...prev.doc.pages, page],
        pageOrder: [...prev.doc.pageOrder, page.id],
      });
      return { doc, confirmError: null };
    }

    case 'deletePage': {
      const pages = prev.doc.pages.filter((p) => p.id !== action.pageId);
      const pageOrder = prev.doc.pageOrder.filter((id) => id !== action.pageId);
      return {
        doc: applyContentChange(prev.doc, { pages, pageOrder }),
        confirmError: null,
      };
    }

    case 'updatePage': {
      const pages = prev.doc.pages.map((p) =>
        p.id === action.pageId ? { ...p, ...action.patch } : p,
      );
      // 文字内容变化也会使定稿失效（指纹包含标题与正文）
      return {
        doc: applyContentChange(prev.doc, { pages }),
        confirmError: null,
      };
    }

    case 'movePage': {
      const { fromIndex, toIndex } = action;
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= prev.doc.pageOrder.length ||
        toIndex >= prev.doc.pageOrder.length
      ) {
        // 连续拖同页（落到原位）是合法空操作，状态保持不变
        return prev;
      }
      const order = [...prev.doc.pageOrder];
      const [moved] = order.splice(fromIndex, 1);
      order.splice(toIndex, 0, moved);
      return {
        doc: applyContentChange(prev.doc, { pageOrder: order }),
        confirmError: null,
      };
    }

    case 'setCopies': {
      const copies = Math.max(1, Math.floor(action.copies) || 1);
      if (copies === prev.doc.copies) return prev;
      return { doc: applyContentChange(prev.doc, { copies }), confirmError: null };
    }

    case 'setBlankLimit': {
      const blankLimit = Math.max(0, Math.floor(action.blankLimit) || 0);
      if (blankLimit === prev.doc.blankLimit) return prev;
      return { doc: applyContentChange(prev.doc, { blankLimit }), confirmError: null };
    }

    case 'setTimeLimit': {
      return {
        doc: applyContentChange(prev.doc, { timeLimit: action.timeLimit }),
        confirmError: null,
      };
    }

    case 'setStrategy': {
      if (action.strategy === prev.doc.strategy) return prev;
      return {
        doc: applyContentChange(prev.doc, { strategy: action.strategy }),
        confirmError: null,
      };
    }

    case 'confirmProof': {
      const plan = prev.doc.plan;
      if (!plan) {
        return { ...prev, confirmError: '计划尚未生成，不能确认' };
      }
      const result = validatePlan(plan);
      if (!result.ok) {
        // 超限不能确认：把全部校验原因返回给界面
        return { ...prev, confirmError: result.errors.join('；') };
      }
      const fingerprint = computeFingerprint({
        pagesInOrder: pagesInOrder(prev.doc),
        copies: prev.doc.copies,
      });
      const doc: ProjectDocument = {
        ...prev.doc,
        proofStatus: 'confirmed' satisfies ProofStatus,
        confirmedSnapshot: {
          fingerprint,
          pageCount: prev.doc.pageOrder.length,
          copies: prev.doc.copies,
          confirmedAt: Date.now(),
        },
        updatedAt: Date.now(),
      };
      return { doc, confirmError: null };
    }

    case 'clearRecoveryFlag':
      return { doc: { ...prev.doc, saveInProgress: false }, confirmError: null };

    default:
      return prev;
  }
}

export { createId, pagesInOrder };
