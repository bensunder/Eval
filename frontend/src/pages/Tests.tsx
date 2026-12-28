import { useState } from 'react';
import type { ApiTestReport, BrowserRun, LoadReport, PlanResponse, ShopBuild } from '../../../backend/src/contracts';
import { api, download, percent, useAction } from '../api';
import { Code, ErrorNote, Status } from '../ui';
import type { PageProps } from './types';

const REQUIREMENT = `A shopper adds a Summit jacket and a Camp mug to the cart.
Apply coupon "TRAIL10".
The discount should be $25.40 and the total should be $228.60.
Enter email sam@example.com.
Place the order.
Expect to see "your order is placed".`;

const ACTIONS = {
  fill: 'Type into',
  click: 'Click',
  expectText: 'Check text of',
  expectVisible: 'Check visible',
  expectHidden: 'Check hidden',
} as const;
const readable = (key: string) => key.replace(/([A-Z0-9]+)/g, ' $1').toLowerCase();

const HEADLINE: Record<BrowserRun['verdict'], string> = {
  passed: 'Passed',
  passed_with_healing: 'Passed after healing, review the new locators',
  failed: 'Failed on a real difference',
};

export function Tests({ overview, onSpend }: PageProps) {
  const [requirement, setRequirement] = useState(REQUIREMENT);
  const [plan, setPlan] = useState<PlanResponse>();
  const [build, setBuild] = useState<ShopBuild>('classic');
  const [result, setResult] = useState<BrowserRun>();
  const [contract, setContract] = useState<ApiTestReport>();
  const [load, setLoad] = useState<LoadReport>();
  const planning = useAction();
  const running = useAction();
  const contracts = useAction();
  const loading = useAction();

  const chooseBuild = (next: ShopBuild) => {
    setBuild(next);
    setResult(undefined);
    setContract(undefined);
    setLoad(undefined);
  };
  const label = overview.builds.find((entry) => entry.id === build)?.label;
  const failures = contract?.results.filter((entry) => !entry.passed) ?? [];

  return (
    <>
      <h1>Write the test in plain English</h1>
      <p className="lede">
        The model writes a plan, not code. Steps that point at something missing from the page are rejected before
        anything runs.
      </p>
      <form
        className="ask"
        onSubmit={(event) => {
          event.preventDefault();
          void planning.run(async () => {
            setResult(undefined);
            setPlan(await api<PlanResponse>('/api/tests/plan', { requirement }));
            onSpend();
          });
        }}
      >
        <label className="field">
          Requirement
          <textarea rows={6} maxLength={1500} value={requirement} onChange={(event) => setRequirement(event.target.value)} />
        </label>
        <button type="submit" disabled={planning.busy}>
          {planning.busy ? 'Generating…' : 'Generate test'}
        </button>
      </form>
      <ErrorNote message={planning.error} />

      {plan && !plan.review.accepted && (
        <section>
          <h2>The plan was rejected</h2>
          <ul className="problems">
            {plan.review.problems.map((problem) => (
              <li key={problem}>
                <Status ok={false}>{problem}</Status>
              </li>
            ))}
          </ul>
        </section>
      )}
      {plan?.code && (
        <Code text={plan.code} name="shop.spec.ts" onDownload={() => download('shop.spec.ts', plan.code)} />
      )}

      <section>
        <div className="section-head">
          <h2>Run it against a build of the shop</h2>
          <div className="segmented">
            {overview.builds.map((entry) => (
              <button
                key={entry.id}
                type="button"
                aria-pressed={build === entry.id}
                onClick={() => chooseBuild(entry.id as ShopBuild)}
              >
                {entry.label}
              </button>
            ))}
          </div>
        </div>
        <div className="actions">
          <button
            type="button"
            disabled={!plan?.review.accepted || running.busy}
            onClick={() =>
              void running.run(async () => {
                if (plan) setResult(await api<BrowserRun>('/api/tests/run', { plan: plan.plan, build }));
              })
            }
          >
            {running.busy ? 'Running in Chromium…' : 'Run browser test'}
          </button>
          <button
            type="button"
            disabled={contracts.busy}
            onClick={() =>
              void contracts.run(async () => setContract(await api<ApiTestReport>('/api/tests/api', { build })))
            }
          >
            {contracts.busy ? 'Running…' : 'Run API contract tests'}
          </button>
          <button
            type="button"
            disabled={loading.busy}
            onClick={() => void loading.run(async () => setLoad(await api<LoadReport>('/api/tests/load', { build })))}
          >
            {loading.busy ? 'Loading for 5 seconds…' : 'Run load test'}
          </button>
          <a href={`/shop/${build}/`} target="_blank" rel="noreferrer">
            Open this shop
          </a>
        </div>
        {!plan?.review.accepted && <p className="muted">Generate a test first to run it in the browser.</p>}
        <ErrorNote message={running.error || contracts.error || loading.error} />
      </section>

      {result && (
        <section>
          <h2>
            <Status ok={result.verdict !== 'failed'}>{HEADLINE[result.verdict]}</Status>
          </h2>
          <p className="muted">
            {label}, {(result.durationMs / 1000).toFixed(1)} seconds. Healing changes where a test looks, never what it
            expects.
          </p>
          <div className="browser-run">
            <table>
              <thead>
                <tr>
                  <th>Step</th>
                  <th>Result</th>
                  <th>Healing</th>
                </tr>
              </thead>
              <tbody>
                {result.steps.map((step, position) => (
                  <tr key={`${position}-${step.target}`} className={step.status === 'skipped' ? 'skipped' : ''}>
                    <td>
                      {ACTIONS[step.action]} {readable(step.target)}
                    </td>
                    <td>
                      {step.status === 'skipped' ? 'Not run' : <Status ok={step.status !== 'failed'}>{step.detail}</Status>}
                    </td>
                    <td>
                      {step.healing?.element
                        ? `Now “${step.healing.element.name}”, ${percent(step.healing.confidence)} match`
                        : step.healing?.reason}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <img src={result.screenshot} alt={`The shop at the end of the test on ${label}`} />
          </div>
        </section>
      )}

      {contract && (
        <section>
          <h2>
            <Status ok={failures.length === 0}>
              {contract.results.length - failures.length} of {contract.results.length} API contract tests passed
            </Status>
          </h2>
          <p className="muted">
            Generated from the API contract: valid requests, missing fields, boundaries, wrong types, unknown values and
            missing keys.
          </p>
          <table>
            <thead>
              <tr>
                <th>Test</th>
                <th>Technique</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {[...failures, ...contract.results.filter((entry) => entry.passed)].map((entry) => (
                <tr key={entry.name}>
                  <td>{entry.name}</td>
                  <td>{entry.technique}</td>
                  <td>
                    <Status ok={entry.passed}>{entry.detail}</Status>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="foot">
            <a href="/api/tests/postman.json" download="shop-api.postman_collection.json">
              Download as a Postman collection
            </a>
            <a href="/api/tests/ShopApiContractTest.java" download="ShopApiContractTest.java">
              Download as REST Assured (Java)
            </a>
          </p>
        </section>
      )}

      {load && (
        <section>
          <h2>Load test</h2>
          <p className="muted">
            95th percentile target: {load.targetMs} ms. The load generator shares this server with the shop, so treat the
            numbers as a method check, not a capacity figure.
          </p>
          <table>
            <thead>
              <tr>
                <th className="number">Users</th>
                <th className="number">Requests per second</th>
                <th className="number">Median</th>
                <th className="number">95th</th>
                <th className="number">99th</th>
                <th className="number">Errors</th>
                <th>Target</th>
              </tr>
            </thead>
            <tbody>
              {load.stages.map((stage) => (
                <tr key={stage.users}>
                  <td className="number">{stage.users}</td>
                  <td className="number">{Math.round(stage.perSecond).toLocaleString()}</td>
                  <td className="number">{stage.p50.toFixed(0)} ms</td>
                  <td className="number">{stage.p95.toFixed(0)} ms</td>
                  <td className="number">{stage.p99.toFixed(0)} ms</td>
                  <td className="number">{stage.errors}</td>
                  <td>
                    <Status ok={stage.withinTarget}>{stage.withinTarget ? 'Met' : 'Missed'}</Status>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
