import type { LogicPage, ProjectDocument, ProjectExport } from '../domain/types';
import { createPlan } from '../domain/planner';

export const SCHEMA_VERSION = 1;

export function createId(prefix: string): string {
  // crypto.randomUUID 在所有现代浏览器与 jsdom 中可用
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

/** 新建工程时的示例页：以文字和矩形构成样页 */
export function createSamplePages(count = 18): LogicPage[] {
  return Array.from({ length: count }, (_, i) => ({
    id: createId('page'),
    title: `样页 ${i + 1}`,
    body: `这是第 ${i + 1} 页的正文段落，用于演示拼版页位。生产员可在左侧编辑文字、拖动调整顺序。`,
  }));
}

export function createBlankPage(index: number): LogicPage {
  return {
    id: createId('page'),
    title: `新页 ${index}`,
    body: '请在此输入正文内容。',
  };
}

export function createProject(name = '未命名订单'): ProjectDocument {
  const pages = createSamplePages();
  const now = Date.now();
  const pageOrder = pages.map((p) => p.id);
  // 新建即派生计划，保证首屏在任何用户操作前就有完整拼版与工时
  const plan = createPlan({
    pageOrder,
    copies: 1,
    blankLimit: 6,
    timeLimit: 22,
    strategy: 'paper-first',
  });
  return {
    id: createId('proj'),
    name,
    pages,
    pageOrder,
    copies: 1,
    blankLimit: 6,
    timeLimit: 22,
    strategy: 'paper-first',
    plan,
    proofStatus: 'draft',
    confirmedSnapshot: null,
    contentVersion: 1,
    updatedAt: now,
    createdAt: now,
    saveInProgress: false,
    schemaVersion: SCHEMA_VERSION,
  };
}

export function toExport(doc: ProjectDocument): ProjectExport {
  return {
    format: 'imposition-workbench-json',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: Date.now(),
    project: structuredClone(doc),
  };
}

/** 重开工程 JSON：做最基本的结构校验，失败时抛出带中文说明的错误 */
export function parseImport(jsonText: string): ProjectDocument {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new Error('文件不是合法 JSON，无法打开');
  }
  const container = raw as Partial<ProjectExport>;
  const doc = (
    container && container.format === 'imposition-workbench-json'
      ? container.project
      : raw
  ) as Partial<ProjectDocument> | undefined;

  if (!doc || typeof doc.id !== 'string' || !Array.isArray(doc.pages)) {
    throw new Error('缺少工程必需字段（id / pages），不是本工作台的工程文件');
  }
  if (!Array.isArray(doc.pageOrder) || doc.pageOrder.length !== doc.pages.length) {
    throw new Error('正文顺序 pageOrder 与页面列表不一致，工程文件已损坏');
  }
  const ids = new Set(doc.pages.map((p) => p.id));
  if (ids.size !== doc.pages.length) {
    throw new Error('页面 id 存在重复，工程文件已损坏');
  }
  if (!doc.pageOrder.every((id) => ids.has(id))) {
    throw new Error('pageOrder 引用了不存在的页面，工程文件已损坏');
  }
  // 重开的工程视为待重审：即使带有 confirmedSnapshot，也需要重新确认
  const incoming = doc as ProjectDocument;
  return {
    ...incoming,
    saveInProgress: false,
    proofStatus:
      incoming.proofStatus === 'confirmed'
        ? 'pending-review'
        : incoming.proofStatus ?? 'draft',
  };
}
