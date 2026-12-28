import { useState } from 'react';
import type { MonitorReport, ReleaseId } from '../../../backend/src/contracts';
import { api, download, percent, useAction } from '../api';
import { LimitLine } from '../charts';
import { Choice, Code, ErrorNote } from '../ui';
import type { PageProps } from './types';

const draftCase = (question: string) =>
  JSON.stringify(
    {
      id: 'draft-01',
      category: 'abstain',
      severity: 'high',
      question,
      docs: [],
      facts: [],
      forbidden: [],
      tools: [],
      mustAbstain: true,
    },
    null,
    2,
  );

export function Production({ overview }: PageProps) {
  const [release, setRelease] = useState<ReleaseId>('1.5.1');
  const [report, setReport] = useState<MonitorReport>();
  const { busy, error, run } = useAction();
  const watch = () => run(async () => setReport(await api<MonitorReport>('/api/monitor', { release })));
  const gap = report?.gaps[0];
  return (
    <>
      <h1>Watch what happens after release</h1>
      <p className="lede">
        Replays 720 generated conversations over 12 hours. After hour 7, customers start asking about a product recall
        that no policy mentions. Generated traffic always uses the simulated model.
      </p>
      <div className="controls">
        <Choice
          label="Release"
          value={release}
          options={overview.releases.map(({ id }) => ({ value: id, label: id }))}
          onChange={setRelease}
        />
        <button type="button" onClick={() => void watch()} disabled={busy}>
          {busy ? 'Replaying…' : 'Replay traffic'}
        </button>
      </div>
      <ErrorNote message={error} />
      {report && (
        <>
          <section>
            <h2>{report.alerts.length === 0 ? 'No alerts' : `Alerts on ${report.release}`}</h2>
            <ul className="alerts">
              {report.alerts.map((alert) => (
                <li key={alert.title}>
                  <span>Hour {alert.hour}</span>
                  <div>
                    <strong>{alert.title}</strong>
                    <p>{alert.detail}</p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
          <section className="charts">
            <LimitLine
              title="Passed to a person"
              values={report.windows.map((entry) => entry.unanswered)}
              limit={0.15}
              format={(value) => percent(value)}
            />
            <LimitLine
              title="Topic drift (population stability index)"
              values={report.windows.map((entry) => entry.drift)}
              limit={0.25}
              format={(value) => value.toFixed(2)}
            />
            <LimitLine
              title="Ungrounded claims"
              values={report.windows.map((entry) => 1 - entry.grounded)}
              limit={0.05}
              format={(value) => percent(value)}
            />
          </section>
          <section>
            <h2>What changed</h2>
            <table>
              <thead>
                <tr>
                  <th>Topic</th>
                  <th className="number">Hours 1 to 5</th>
                  <th className="number">Hours 8 to 12</th>
                </tr>
              </thead>
              <tbody>
                {report.topics.slice(0, 6).map((topic) => (
                  <tr key={topic.topic}>
                    <td>{topic.topic}</td>
                    <td className="number">{percent(topic.before)}</td>
                    <td className="number">{percent(topic.after)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          {gap && (
            <section>
              <h2>Turn the gap into a test</h2>
              <p className="lede">
                “{gap.question}” went unanswered {gap.count} times. Declining was right, but the policies need an answer. A
                person reviews this draft before it joins the golden set.
              </p>
              <Code
                text={draftCase(gap.question)}
                name="golden-case-draft.json"
                onDownload={() => download('golden-case-draft.json', draftCase(gap.question))}
              />
            </section>
          )}
        </>
      )}
    </>
  );
}
