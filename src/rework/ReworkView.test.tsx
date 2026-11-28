import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createReworkDocument } from './domain';
import { ReworkContext, type ReworkContextValue } from './ReworkContext';
import { ReworkView } from './ReworkView';
import { reworkReducer } from './reducer';

function harness() {
  const state = reworkReducer(
    { doc: createReworkDocument(), error: null },
    { type: 'load', doc: createReworkDocument() },
  );
  const value: ReworkContextValue = {
    doc: state.doc,
    error: null,
    saving: false,
    dispatch: () => undefined,
    reset: () => undefined,
  };
  return (
    <ReworkContext.Provider value={value}>
      <ReworkView />
    </ReworkContext.Provider>
  );
}

describe('返工补印视图冒烟渲染', () => {
  it('渲染策略对照 15/12、首册 5/7 分钟、三册返工单与复验', () => {
    const html = renderToString(harness());
    // 两路工时与首册交付
    expect(html).toContain('按册专包');
    expect(html).toContain('同版本合批');
    expect(html).toContain('第 5 分钟');
    expect(html).toContain('第 7 分钟');
    expect(html).toContain('6 张');
    // 三册成品号
    expect(html).toContain('成品-1001');
    expect(html).toContain('成品-1002');
    expect(html).toContain('成品-1003');
    // 返工单要素
    expect(html).toContain('当前欠帖');
    expect(html).toContain('已配册');
    expect(html).toContain('整册复验');
    // 未完成量与责任
    expect(html).toContain('未完成欠帖');
    expect(html).toContain('未认领');
    // 关单拦截文字
    expect(html).toContain('不能关单');
  });
});
