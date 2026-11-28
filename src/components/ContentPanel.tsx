import { useRef, useState } from 'react';
import type { LogicPage } from '../domain/types';
import { useProject } from '../state/ProjectContext';

/** 内容与正文顺序面板：文字编辑 + 拖拽排序（拖到原位为空操作，允许连续拖同页） */
export function ContentPanel() {
  const { doc, dispatch } = useProject();
  const [editingId, setEditingId] = useState<string | null>(null);
  const dragIndex = useRef<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  const byId = new Map(doc.pages.map((p) => [p.id, p]));
  const ordered: LogicPage[] = doc.pageOrder
    .map((id) => byId.get(id))
    .filter((p): p is LogicPage => Boolean(p));

  return (
    <section className="panel content-panel" aria-label="正文内容与顺序">
      <header className="panel__header">
        <h2>正文与顺序（共 {ordered.length} 页）</h2>
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => dispatch({ type: 'addPage' })}
        >
          ＋ 新增页
        </button>
      </header>
      <p className="panel__hint">
        拖动卡片调整正文顺序；每张卡片有稳定 id，重排与重开工程后身份不变。拖回原位不会改动计划。
      </p>
      <ol className="page-list">
        {ordered.map((page, index) => {
          const isEditing = editingId === page.id;
          return (
            <li
              key={page.id}
              className={
                'page-card' +
                (overIndex === index ? ' page-card--over' : '') +
                (dragIndex.current === index ? ' page-card--dragging' : '')
              }
              draggable
              onDragStart={(e) => {
                dragIndex.current = index;
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', page.id);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (overIndex !== index) setOverIndex(index);
              }}
              onDragLeave={() => {
                if (overIndex === index) setOverIndex(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const from = dragIndex.current;
                setOverIndex(null);
                dragIndex.current = null;
                if (from === null) return;
                // 连续拖同页 / 落到原位：合法空操作，状态与计划均不变
                dispatch({ type: 'movePage', fromIndex: from, toIndex: index });
              }}
              onDragEnd={() => {
                dragIndex.current = null;
                setOverIndex(null);
              }}
            >
              <div className="page-card__row">
                <span className="page-card__grip" title="拖动排序" aria-hidden>
                  ⠿
                </span>
                <span className="page-card__order">#{index + 1}</span>
                {isEditing ? (
                  <div className="page-card__editor">
                    <input
                      className="input"
                      value={page.title}
                      placeholder="标题"
                      onChange={(e) =>
                        dispatch({
                          type: 'updatePage',
                          pageId: page.id,
                          patch: { title: e.target.value },
                        })
                      }
                    />
                    <textarea
                      className="input textarea"
                      value={page.body}
                      rows={3}
                      placeholder="正文"
                      onChange={(e) =>
                        dispatch({
                          type: 'updatePage',
                          pageId: page.id,
                          patch: { body: e.target.value },
                        })
                      }
                    />
                    <button
                      type="button"
                      className="btn btn--small"
                      onClick={() => setEditingId(null)}
                    >
                      完成
                    </button>
                  </div>
                ) : (
                  <div className="page-card__text">
                    <strong>{page.title}</strong>
                    <p>{page.body}</p>
                    <code className="page-card__id">{page.id}</code>
                  </div>
                )}
                <div className="page-card__actions">
                  <button
                    type="button"
                    className="btn btn--small"
                    onClick={() =>
                      setEditingId(isEditing ? null : page.id)
                    }
                  >
                    {isEditing ? '收起' : '编辑'}
                  </button>
                  <button
                    type="button"
                    className="btn btn--small btn--danger"
                    onClick={() => {
                      if (window.confirm(`删除「${page.title}」？空白会在书尾重新平衡。`)) {
                        dispatch({ type: 'deletePage', pageId: page.id });
                      }
                    }}
                  >
                    删除
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
