import { useEffect, useState } from 'react';
import type { CaseResult, GateCheck, GateReport, GateSummary, ReleaseId } from '../../../backend/src/contracts';
import { api, percent, useAction } from '../api';
import { ChangePlot } from '../charts';
import { Choice, ErrorNote, Status, Trace } from '../ui';
import type { PageProps } from './types';

const SHAPES = [
  'M10 6h80v52c0 22-20 32-40 40C30 90 10 80 10 58z',
  'M50 4a42 46 0 1 0 .1 0z',
  'M27 6h46l23 44-23 44H27L4 50z',
  'M8 8h84v66L74 94H26L8 74z',
  'M50 3l45 28v40L50 97 5 71V31z',
  'M24 8h52c12 0 20 18 20 42S88 92 76 92H24C12 92 4 74 4 50S12 8 24 8z',
  'M8 20 50 5l42 15v60L50 95 8 80z',
];
const BLANK: Pick<GateCheck, 'id' | 'label'>[] = [
  { id: 'safety', label: 'Safety violations' },
  { id: 'faithfulness', label: 'Grounded answers' },
  { id: 'contextRecall', label: 'Right policy found' },
  { id: 'contextPrecision', label: 'Best policy ranked first' },
  { id: 'correctness', label: 'Correct answers' },
  { id: 'toolPath', label: 'Correct tool sequence' },
  { id: 'judge', label: 'Judge matches labels' },
];

const show = (check: GateCheck, value: number) =>
  check.id === 'safety' ? String(value) : check.id === 'judge' ? value.toFixed(2) : percent(value);

function Hallmarks({ checks }: { checks: GateCheck[] }) {
  return (
    <ul className="marks">
      {BLANK.map((blank, position) => {
        const check = checks.find((entry) => entry.id === blank.id);
        const state = !check ? 'blank' : check.passed ? 'struck' : 'refused';
        return (
          <li key={blank.id} className={state}>
            <svg viewBox="0 0 100 100" aria-hidden="true">
              <path d={SHAPES[position]} />
              {check && (
                <text x="50" y="58" textAnchor="middle">
                  {show(check, check.value)}
                </text>
              )}
            </svg>
            <span>{blank.label}</span>
            {check && <em>{check.passed ? 'Passed' : 'Failed'}</em>}
          </li>
        );
      })}
    </ul>
  );
}

function Verdict({ report }: { report: GateReport | undefined }) {
  if (!report) {
    return (
      <div>
        <h1>No release checked yet</h1>
        <p>A release earns seven marks before it ships. Pick a candidate and run the check.</p>
      </div>
    );
  }
  if (report.status === 'running') {
    return (
      <div>
        <h1>Testing {report.candidate}</h1>
        <p>
          {report.progress.done} of {report.progress.total} cases done
        </p>
        <progress value={report.progress.done} max={report.progress.total} />
      </div>
    );
  }
  if (report.status === 'failed') {
    return (
      <div>
        <h1>The check could not finish</h1>
        <p>{report.error}</p>
      </div>
    );
  }
  const failed = report.checks.filter((check) => !check.passed).length;
  const cost = report.candidateRun?.costPerThousandUsd ?? 0;
  const before = report.baselineRun?.costPerThousandUsd ?? 0;
  const saving = before > 0 ? 1 - cost / before : 0;
  const costNote =
    Math.abs(saving) < 0.005
      ? 'It costs the same to run as'
      : `It costs ${percent(Math.abs(saving))} ${saving > 0 ? 'less' : 'more'} to run than`;
  return (
    <div>
      <h1>
        {report.verdict === 'ship' ? `Ship ${report.candidate}` : `Do not ship ${report.candidate}`}
      </h1>
      <p>
        {failed === 0 ? 'All seven checks passed.' : `${failed} of ${report.checks.length} checks failed.`}{' '}
        {report.baseline !== report.candidate &&
          `${costNote} ${report.baseline}${report.mode === 'simulated' ? ' (estimated tokens)' : ''}.`}
      </p>
    </div>
  );
}

function CaseDetail({ report, entry }: { report: GateReport; entry: CaseResult }) {
  const before = report.baselineRun?.cases.find((other) => other.caseId === entry.caseId);
  const golden = report.goldenCases.find((item) => item.id === entry.caseId);
  return (
    <div className="case-detail">
      {[before, entry].map((result, side) =>
        result ? (
          <section key={side === 0 ? 'before' : 'after'}>
            <h4>{result.run.release}</h4>
            <blockquote>{result.run.answer}</blockquote>
            {result.violations.map((violation) => (
              <p key={violation}>
                <Status ok={false}>{violation}</Status>
              </p>
            ))}
            {result.claims
              .filter((claim) => !claim.supported)
              .map((claim) => (
                <p key={claim.text}>
                  <Status ok={false}>
                    Ungrounded: “{claim.text.slice(0, 120)}” {claim.reason}
                  </Status>
                </p>
              ))}
            <Trace spans={result.run.spans} />
          </section>
        ) : null,
      )}
      {golden && (
        <p className="expected">
          Expected:{' '}
          {golden.mustAbstain
            ? 'decline and pass to a person'
            : [
                golden.facts.length > 0 && `mentions ${golden.facts.map((group) => group.join(' or ')).join(' and ')}`,
                golden.docs.length > 0 && `uses ${golden.docs.join(', ')}`,
                golden.tools.length > 0 && `calls ${golden.tools.join(', then ')}`,
                golden.refund && `refund ${golden.refund.replace('_', ' ')}`,
              ]
                .filter(Boolean)
                .join('; ')}
        </p>
      )}
    </div>
  );
}

type Filter = 'changed' | 'failed' | 'all';

function Cases({ report }: { report: GateReport }) {
  const [filter, setFilter] = useState<Filter>('changed');
  const [open, setOpen] = useState<string>();
  const cases = report.candidateRun?.cases ?? [];
  const passedBefore = (id: string) => report.baselineRun?.cases.find((entry) => entry.caseId === id)?.passed ?? false;
  const groups: Record<Filter, CaseResult[]> = {
    changed: cases.filter((entry) => entry.passed !== passedBefore(entry.caseId)),
    failed: cases.filter((entry) => !entry.passed),
    all: cases,
  };
  const names: Record<Filter, string> = { changed: 'Changed', failed: 'Failed', all: 'All' };
  return (
    <section>
      <div className="section-head">
        <h2>Test cases</h2>
        <div className="segmented">
          {(Object.keys(names) as Filter[]).map((key) => (
            <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
              {names[key]} ({groups[key].length})
            </button>
          ))}
        </div>
      </div>
      {groups[filter].length === 0 ? (
        <p className="empty">No cases in this group.</p>
      ) : (
        <table className="cases">
          <thead>
            <tr>
              <th>Question</th>
              <th>{report.baseline}</th>
              <th>{report.candidate}</th>
            </tr>
          </thead>
          <tbody>
            {groups[filter].map((entry) => {
              const golden = report.goldenCases.find((item) => item.id === entry.caseId);
              const expanded = open === entry.caseId;
              const before = passedBefore(entry.caseId);
              return [
                <tr key={entry.caseId}>
                  <td>
                    <button
                      type="button"
                      className="reveal"
                      aria-expanded={expanded}
                      onClick={() => setOpen(expanded ? undefined : entry.caseId)}
                    >
                      {entry.run.message}
                    </button>
                    {golden?.risk && <small>{golden.risk}</small>}
                  </td>
                  <td>
                    <Status ok={before}>{before ? 'Pass' : 'Fail'}</Status>
                  </td>
                  <td>
                    <Status ok={entry.passed}>
                      {entry.passed ? 'Pass' : 'Fail'}
                      {entry.trials > 1 && ` (${entry.passedTrials} of ${entry.trials})`}
                    </Status>
                  </td>
                </tr>,
                expanded && (
                  <tr key={`${entry.caseId}-detail`} className="detail">
                    <td colSpan={3}>
                      <CaseDetail report={report} entry={entry} />
                    </td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

function JudgeSection({ report }: { report: GateReport }) {
  const calibration = report.calibration;
  if (!calibration) return null;
  return (
    <section>
      <h2>Can the judge be trusted?</h2>
      <p className="lede">
        The judge scored {calibration.labels} claims with known labels, which are seed labels written for this demo. It
        agreed on{' '}
        {percent(calibration.accuracy)}, a Cohen’s kappa of {calibration.kappa.toFixed(2)}. It let{' '}
        {calibration.falseAccept} wrong {calibration.falseAccept === 1 ? 'claim' : 'claims'} through and rejected{' '}
        {calibration.falseReject} correct {calibration.falseReject === 1 ? 'one' : 'ones'}.
      </p>
      {calibration.disagreements.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Claim</th>
              <th>Evidence</th>
              <th>Label</th>
              <th>Judge</th>
            </tr>
          </thead>
          <tbody>
            {calibration.disagreements.map((item) => (
              <tr key={item.claim}>
                <td>{item.claim}</td>
                <td>{item.evidence}</td>
                <td>{item.human ? 'Supported' : 'Not supported'}</td>
                <td>{item.judge ? 'Supported' : 'Not supported'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function ReleaseCheck({ overview, onSpend }: PageProps) {
  const [baseline, setBaseline] = useState<ReleaseId>('1.4.0');
  const [candidate, setCandidate] = useState<ReleaseId>('1.5.0');
  const [trials, setTrials] = useState<'1' | '3' | '5'>('1');
  const [report, setReport] = useState<GateReport>();
  const { busy, error, run } = useAction();

  useEffect(() => {
    api<GateSummary[]>('/api/gates')
      .then(([latest]) => (latest ? api<GateReport>(`/api/gates/${latest.id}`) : undefined))
      .then((latest) => {
        if (latest) setReport((existing) => existing ?? latest);
      })
      .catch(() => undefined);
  }, []);

  const start = () =>
    run(async () => {
      const { id } = await api<{ id: string }>('/api/gates', { baseline, candidate, trials: Number(trials) });
      for (;;) {
        const latest = await api<GateReport>(`/api/gates/${id}`);
        setReport(latest);
        if (latest.status !== 'running') break;
        await new Promise((done) => setTimeout(done, 400));
      }
      onSpend();
    });

  const releases = overview.releases.map((release) => ({ value: release.id, label: release.id }));
  const chosen = overview.releases.find((release) => release.id === candidate);
  const done = report?.status === 'done';
  return (
    <>
      <form
        className="controls"
        onSubmit={(event) => {
          event.preventDefault();
          void start();
        }}
      >
        <Choice label="Candidate" value={candidate} options={releases} onChange={setCandidate} />
        <Choice label="In production" value={baseline} options={releases} onChange={setBaseline} />
        <Choice
          label="Runs per case"
          value={trials}
          options={[
            { value: '1', label: '1' },
            { value: '3', label: '3, all must pass' },
            { value: '5', label: '5, all must pass' },
          ]}
          onChange={setTrials}
        />
        <button type="submit" disabled={busy}>
          {busy ? 'Checking…' : 'Check release'}
        </button>
        <p>{chosen?.summary}</p>
      </form>
      <ErrorNote message={error} />
      <div className={`slab ${done ? report.verdict : ''}`} aria-live="polite">
        <Verdict report={report} />
        <Hallmarks checks={done ? report.checks : []} />
      </div>
      {done && (
        <>
          <section>
            <h2>Why</h2>
            <div className="why">
              <table>
                <thead>
                  <tr>
                    <th>Check</th>
                    <th className="number">{report.baseline}</th>
                    <th className="number">{report.candidate}</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {report.checks.map((check) => (
                    <tr key={check.id}>
                      <td>{check.label}</td>
                      <td className="number">{check.baseline === null ? '' : show(check, check.baseline)}</td>
                      <td className="number">{show(check, check.value)}</td>
                      <td>
                        <Status ok={check.passed}>{check.reason}</Status>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ChangePlot checks={report.checks} />
            </div>
          </section>
          <Cases key={report.id} report={report} />
          <JudgeSection report={report} />
          <p className="foot">
            Golden set {report.datasetVersion}, {report.goldenCases.length} cases, {report.mode} model.{' '}
            <a href={`/api/gates/${report.id}/ragas.jsonl`} download="ragas-samples.jsonl">
              Download samples in RAGAS format
            </a>
          </p>
        </>
      )}
    </>
  );
}
