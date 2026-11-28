import { useState } from 'react';
import { AppHeader } from './components/AppHeader';
import { ContentPanel } from './components/ContentPanel';
import { PlanPanel } from './components/PlanPanel';
import { PressPreview } from './components/PressPreview';
import { ProofPanel } from './components/ProofPanel';
import { ProjectProvider } from './state/ProjectContext';
import { ReworkProvider } from './rework/ReworkContext';
import { ReworkView } from './rework/ReworkView';

type Tab = 'imposition' | 'rework';

/** 拼版工作台：主工作台 + 返工补印两个视图 */
export function AppLayout() {
  const [tab, setTab] = useState<Tab>('imposition');
  return (
    <div className="app-shell">
      <AppHeader />
      <nav className="app-tabs" aria-label="工作视图">
        <button
          type="button"
          className={'app-tab' + (tab === 'imposition' ? ' app-tab--active' : '')}
          onClick={() => setTab('imposition')}
        >
          拼版工作台
        </button>
        <button
          type="button"
          className={'app-tab' + (tab === 'rework' ? ' app-tab--active' : '')}
          onClick={() => setTab('rework')}
        >
          返工补印
        </button>
      </nav>
      {tab === 'imposition' ? (
        <main className="app-main">
          <div className="app-col app-col--left">
            <ContentPanel />
            <PlanPanel />
          </div>
          <div className="app-col app-col--right">
            <ProofPanel />
            <PressPreview />
          </div>
        </main>
      ) : (
        <main className="app-main app-main--single">
          <ReworkProvider>
            <ReworkView />
          </ReworkProvider>
        </main>
      )}
      <footer className="app-footer">
        装订规则：每帖 8 或 12 页；每 4 个逻辑页一张双面纸；不足部分在整本正文末尾补空白。
        正面左右 P-2k / 1+2k，背面左右 2+2k / P-1-2k（k 从 0 起）。
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ProjectProvider>
      <AppLayout />
    </ProjectProvider>
  );
}
