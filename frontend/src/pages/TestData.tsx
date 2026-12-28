import { useState } from 'react';
import type { DataReport, DatasetView } from '../../../backend/src/contracts';
import { api, download, percent, useAction } from '../api';
import { SpendCompare } from '../charts';
import { ErrorNote, Status } from '../ui';

const LEVELS = ['source', 'masked', 'synthetic'] as const;
type Level = (typeof LEVELS)[number];
const TITLES: Record<Level, string> = { source: 'Source', masked: 'Masked', synthetic: 'Synthetic' };
const NOTES: Record<Level, string> = {
  source: 'What production looks like. All people here are invented.',
  masked: 'Keyed pseudonyms. The same customer maps to the same new ID everywhere, so joins still work.',
  synthetic: 'New customers sampled from the learned patterns. No row is copied.',
};

export function TestData() {
  const [report, setReport] = useState<DataReport>();
  const [level, setLevel] = useState<Level>('masked');
  const { busy, error, run } = useAction();
  const make = () => run(async () => setReport(await api<DataReport>('/api/data', { customers: 400 })));
  const row = (label: string, render: (view: DatasetView, key: Level) => React.ReactNode) => (
    <tr>
      <td>{label}</td>
      {LEVELS.map((key) => (
        <td key={key}>{report && render(report[key], key)}</td>
      ))}
    </tr>
  );
  return (
    <>
      <h1>Test data without real people in it</h1>
      <p className="lede">
        Finds personal columns by looking at the values, then masks them or replaces the dataset entirely, and measures
        whether the result is both private and realistic.
      </p>
      <div className="actions">
        <button type="button" onClick={() => void make()} disabled={busy}>
          {busy ? 'Creating…' : 'Create test data'}
        </button>
        {report && (
          <>
            <button type="button" className="quiet" onClick={() => download('customers.csv', report.csv.customers)}>
              Download synthetic customers
            </button>
            <button type="button" className="quiet" onClick={() => download('orders.csv', report.csv.orders)}>
              Download synthetic orders
            </button>
          </>
        )}
      </div>
      <ErrorNote message={error} />
      {report && (
        <>
          <section>
            <div className="section-head">
              <h2>Sample rows</h2>
              <div className="segmented">
                {LEVELS.map((key) => (
                  <button key={key} type="button" aria-pressed={level === key} onClick={() => setLevel(key)}>
                    {TITLES[key]}
                  </button>
                ))}
              </div>
            </div>
            <p className="muted">
              {NOTES[level]} Personal columns found: {report.sensitive.map((entry) => entry.kind.toLowerCase()).join(', ')}.
            </p>
            <table>
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Phone</th>
                  <th>Postcode</th>
                  <th>Birth year</th>
                  <th>Tier</th>
                </tr>
              </thead>
              <tbody>
                {report[level].sample.map((entry) => (
                  <tr key={entry.customerId}>
                    <td>{entry.customerId}</td>
                    <td>{entry.name}</td>
                    <td>{entry.email}</td>
                    <td>{entry.phone}</td>
                    <td>{entry.zip}</td>
                    <td>{entry.birthYear}</td>
                    <td>{entry.tier}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section>
            <h2>Private and realistic?</h2>
            <div className="why">
              <table>
                <thead>
                  <tr>
                    <th>Measure</th>
                    {LEVELS.map((key) => (
                      <th key={key}>{TITLES[key]}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {row('Real emails or IDs present', ({ quality }) => (
                    <Status ok={quality.directIdentifiersCopied === 0}>{quality.directIdentifiersCopied}</Status>
                  ))}
                  {row('People in groups smaller than 5', ({ quality }, key) =>
                    key === 'synthetic' ? (
                      'Not real people'
                    ) : (
                      <Status ok={quality.peopleInSmallGroups === 0}>{quality.peopleInSmallGroups}</Status>
                    ),
                  )}
                  {row('Orders with no customer', ({ quality }) => (
                    <Status ok={quality.orphanOrders === 0}>{quality.orphanOrders}</Status>
                  ))}
                  {row('Gap in order values', ({ quality }) => percent(quality.spendDistance, 1))}
                  {row('Gap in customer tiers', ({ quality }) => percent(quality.tierDistance, 1))}
                </tbody>
              </table>
              <SpendCompare source={report.source.totals} synthetic={report.synthetic.totals} />
            </div>
          </section>
        </>
      )}
    </>
  );
}
