import { beforeEach, describe, expect, it } from 'vitest';
import { createReworkDocument } from './domain';
import { getReworkDoc, putReworkDoc, resetReworkStore } from './persistence';
import { reworkReducer, type ReworkResult } from './reducer';

describe('返工单 IndexedDB 持久化', () => {
  beforeEach(async () => {
    await resetReworkStore();
  });

  it('写入后可读回，返工单元与策略完整', async () => {
    const doc = createReworkDocument();
    doc.strategy = 'combined';
    doc.units[0].claimOwner = '返工员-甲';
    await putReworkDoc(doc);
    const loaded = await getReworkDoc();
    expect(loaded).toBeDefined();
    expect(loaded!.strategy).toBe('combined');
    expect(loaded!.units).toHaveLength(3);
    expect(loaded!.units[0].claimOwner).toBe('返工员-甲');
    expect(loaded!.copies.map((c) => c.finishedNumber)).toEqual([
      '成品-1001',
      '成品-1002',
      '成品-1003',
    ]);
  });

  it('初读无数据返回 undefined', async () => {
    expect(await getReworkDoc()).toBeUndefined();
  });

  it('reducer 推进后写回再读回，安装状态不丢失', async () => {
    let state: ReworkResult = { doc: createReworkDocument(), error: null };
    state = reworkReducer(state, { type: 'runCompliantFlow' });
    await putReworkDoc(state.doc);
    const loaded = await getReworkDoc();
    expect(loaded!.units.every((u) => u.installed)).toBe(true);
  });
});
