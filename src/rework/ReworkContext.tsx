import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createReworkDocument, type ReworkDocument } from './domain';
import { getReworkDoc, putReworkDoc } from './persistence';
import { reworkReducer, type ReworkAction, type ReworkResult } from './reducer';

export interface ReworkContextValue {
  doc: ReworkDocument;
  error: string | null;
  saving: boolean;
  dispatch: (action: ReworkAction) => void;
  reset: () => void;
}

const ReworkContext = createContext<ReworkContextValue | null>(null);
export { ReworkContext };

const AUTOSAVE_MS = 400;

export function ReworkProvider({ children }: { children: ReactNode }) {
  const [state, dispatchRaw] = useReducer(
    reworkReducer,
    null,
    (): ReworkResult => ({ doc: createReworkDocument(), error: null }),
  );
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const docRef = useRef(state.doc);
  docRef.current = state.doc;
  const timer = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stored = await getReworkDoc();
        if (stored && !cancelled) {
          dispatchRaw({ type: 'load', doc: stored });
        }
      } catch (err) {
        console.error('返工库恢复失败', err);
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setSaving(true);
      void putReworkDoc(docRef.current).finally(() => setSaving(false));
    }, AUTOSAVE_MS);
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, [state.doc, ready]);

  const dispatch = useCallback((action: ReworkAction) => {
    dispatchRaw(action);
  }, []);

  const reset = useCallback(() => {
    dispatchRaw({ type: 'reset' });
  }, []);

  const value = useMemo<ReworkContextValue>(
    () => ({ doc: state.doc, error: state.error, saving, dispatch, reset }),
    [state, saving, dispatch, reset],
  );

  if (!ready) {
    return <div className="boot-splash">正在从本地 IndexedDB 恢复返工单…</div>;
  }
  return <ReworkContext.Provider value={value}>{children}</ReworkContext.Provider>;
}

export function useRework(): ReworkContextValue {
  const ctx = useContext(ReworkContext);
  if (!ctx) throw new Error('useRework 必须在 ReworkProvider 内使用');
  return ctx;
}
