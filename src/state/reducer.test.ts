import { describe, expect, it } from 'vitest';
import { projectReducer, type ReducerResult } from './reducer';
import { createProject } from '../db/project';
import { validatePlan } from '../domain/validate';

function freshState(): ReducerResult {
  return projectReducer(
    { doc: createProject('测试订单'), confirmError: null },
    { type: 'load', doc: createProject('测试订单') },
  );
}

describe('状态机：编辑、拖动与定稿失效', () => {
  it('初始 18 页示例计划可通过校验', () => {
    const state = freshState();
    expect(state.doc.pageOrder).toHaveLength(18);
    expect(state.doc.plan).not.toBeNull();
    expect(validatePlan(state.doc.plan!).ok).toBe(true);
    expect(state.doc.proofStatus).toBe('draft');
  });

  it('连续拖同页（from === to）是空操作，计划与版本不变', () => {
    const state = freshState();
    const before = state.doc.contentVersion;
    const orderBefore = [...state.doc.pageOrder];
    const next = projectReducer(state, { type: 'movePage', fromIndex: 3, toIndex: 3 });
    expect(next).toBe(state);
    expect(next.doc.pageOrder).toEqual(orderBefore);
    expect(next.doc.contentVersion).toBe(before);
  });

  it('拖动到不同位置会重排顺序并重新生成计划', () => {
    const state = freshState();
    const firstId = state.doc.pageOrder[0];
    const secondId = state.doc.pageOrder[1];
    const next = projectReducer(state, { type: 'movePage', fromIndex: 0, toIndex: 2 });
    expect(next.doc.pageOrder[2]).toBe(firstId);
    expect(next.doc.contentVersion).toBe(state.doc.contentVersion + 1);
    // 计划由新顺序映射：页位 1 变成原第二页，被移动的首页现在在局部页位 3
    expect(next.doc.plan!.signatures[0].slotToPageId[1]).toBe(secondId);
    expect(next.doc.plan!.signatures[0].slotToPageId[3]).toBe(firstId);
  });

  it('删除正文改变空白：18 页删 1 页后 12+8 方案变 3 空白', () => {
    const state = freshState();
    const targetId = state.doc.pageOrder[0];
    const next = projectReducer(state, { type: 'deletePage', pageId: targetId });
    expect(next.doc.pageOrder).toHaveLength(17);
    // 12+8 容量 20 - 17 = 3 空白
    expect(next.doc.plan!.stats.blankCount).toBe(3);
    expect(validatePlan(next.doc.plan!).ok).toBe(true);
  });

  it('确认定稿后再改份数，计划转待重审且保留旧快照', () => {
    let state = freshState();
    state = projectReducer(state, { type: 'confirmProof' });
    expect(state.doc.proofStatus).toBe('confirmed');
    expect(state.doc.confirmedSnapshot).not.toBeNull();
    const snapshot = state.doc.confirmedSnapshot!;

    state = projectReducer(state, { type: 'setCopies', copies: 3 });
    expect(state.doc.proofStatus).toBe('pending-review');
    // 旧快照仍在，旧文件仍可对应旧内容
    expect(state.doc.confirmedSnapshot).toEqual(snapshot);
    expect(state.doc.copies).toBe(3);
  });

  it('确认定稿后换页（编辑文字）同样转待重审', () => {
    let state = freshState();
    state = projectReducer(state, { type: 'confirmProof' });
    const pageId = state.doc.pageOrder[0];
    state = projectReducer(state, {
      type: 'updatePage',
      pageId,
      patch: { title: '改过的标题' },
    });
    expect(state.doc.proofStatus).toBe('pending-review');
  });

  it('超限方案确认被拦截并返回错误，状态保持草稿', () => {
    let state = freshState();
    state = projectReducer(state, { type: 'setTimeLimit', timeLimit: 5 });
    const blocked = projectReducer(state, { type: 'confirmProof' });
    expect(blocked.doc.proofStatus).toBe('draft');
    expect(blocked.confirmError).toContain('工时');
  });

  it('份数小于 1 会被归一化，非法输入不产生 NaN', () => {
    const state = freshState();
    const next = projectReducer(state, { type: 'setCopies', copies: Number('abc') });
    expect(next.doc.copies).toBeGreaterThanOrEqual(1);
  });
});
