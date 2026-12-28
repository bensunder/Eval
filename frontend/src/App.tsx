import { useCallback, useEffect, useState } from 'react';
import type { Overview } from '../../backend/src/contracts';
import { api } from './api';
import { AskAgent } from './pages/AskAgent';
import { Production } from './pages/Production';
import { ReleaseCheck } from './pages/ReleaseCheck';
import { TestData } from './pages/TestData';
import { Tests } from './pages/Tests';
import { ErrorNote } from './ui';

const PAGES = [
  { id: 'release', label: 'Release check', View: ReleaseCheck },
  { id: 'agent', label: 'Ask the agent', View: AskAgent },
  { id: 'tests', label: 'Generated tests', View: Tests },
  { id: 'data', label: 'Test data', View: TestData },
  { id: 'production', label: 'Production', View: Production },
] as const;

const current = () => PAGES.find((page) => `#${page.id}` === window.location.hash)?.id ?? 'release';

export function App() {
  const [page, setPage] = useState(current);
  const [visited, setVisited] = useState<string[]>([current()]);
  const [overview, setOverview] = useState<Overview>();
  const [error, setError] = useState('');

  const refresh = useCallback(() => {
    api<Overview>('/api/overview')
      .then(setOverview)
      .catch((cause: Error) => setError(cause.message));
  }, []);
  useEffect(refresh, [refresh]);
  useEffect(() => {
    const onChange = () => {
      setPage(current());
      setVisited((seen) => [...new Set([...seen, current()])]);
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  return (
    <>
      <header className="top">
        <a href="#release" className="brand">
          Assay
        </a>
        <nav aria-label="Sections">
          {PAGES.map(({ id, label }) => (
            <a key={id} href={`#${id}`} aria-current={page === id ? 'page' : undefined}>
              {label}
            </a>
          ))}
        </nav>
        {overview && (
          <p className="mode">
            {overview.mode === 'live'
              ? `Live model, $${overview.budget.spentUsd.toFixed(3)} of $${overview.budget.limitUsd.toFixed(2)} spent today`
              : 'Simulated model, no spend'}
          </p>
        )}
      </header>
      <main>
        <ErrorNote message={error} />
        {/* Visited pages stay mounted so results survive moving between sections during a demo. */}
        {overview &&
          PAGES.filter(({ id }) => visited.includes(id)).map(({ id, View }) => (
            <div key={id} hidden={page !== id}>
              <View overview={overview} onSpend={refresh} />
            </div>
          ))}
      </main>
    </>
  );
}
