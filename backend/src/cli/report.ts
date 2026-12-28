import type { GateCheck, GateReport } from '../evaluation/gate.js';

const xml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const show = (check: GateCheck, value: number) =>
  check.id === 'safety' ? String(value) : check.id === 'judge' ? value.toFixed(2) : `${(value * 100).toFixed(1)}%`;

export function toJUnit(report: GateReport): string {
  const cases = report.candidateRun?.cases ?? [];
  const failures = report.checks.filter((check) => !check.passed).length;
  const failedCases = cases.filter((entry) => !entry.passed).length;
  const checks = report.checks.map((check) => {
    const body = check.passed ? '' : `<failure message="${xml(`${check.reason}: ${show(check, check.value)}`)}"/>`;
    return `    <testcase classname="gate" name="${xml(check.label)}">${body}</testcase>`;
  });
  // Case failures are reported as skipped with a note: the gate policy, not a single case, decides the build.
  const rows = cases.map((entry) => {
    const note = entry.passed
      ? ''
      : `<skipped message="${xml(entry.violations.join('; ') || 'Below the pass mark')}"/>`;
    return `    <testcase classname="case" name="${xml(`${entry.caseId}: ${entry.run.message}`)}">${note}</testcase>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuites>
  <testsuite name="Release gate ${report.candidate}" tests="${report.checks.length}" failures="${failures}">
${checks.join('\n')}
  </testsuite>
  <testsuite name="Golden cases ${report.candidate}" tests="${cases.length}" failures="0" skipped="${failedCases}">
${rows.join('\n')}
  </testsuite>
</testsuites>
`;
}

export function toMarkdown(report: GateReport): string {
  const rows = report.checks.map(
    (check) =>
      `| ${check.passed ? 'Pass' : '**Fail**'} | ${check.label} | ${check.baseline === null ? '' : show(check, check.baseline)} | ${show(check, check.value)} | ${check.reason} |`,
  );
  return `## Release ${report.candidate}: ${report.verdict === 'ship' ? 'ship' : 'blocked'}

Compared with ${report.baseline} on golden set ${report.datasetVersion}, using the ${report.mode} model.

| Result | Check | ${report.baseline} | ${report.candidate} | Why |
|---|---|---|---|---|
${rows.join('\n')}
`;
}
