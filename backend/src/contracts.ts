/** The one place the web app imports its types from. */
import type { AgentRelease } from './agent/releases.js';
import type { CustomerRow, DataQuality, SensitiveColumn } from './data/synthetic.js';
import type { GATE_POLICY, GateReport } from './evaluation/gate.js';
import type { ApiTestResult } from './qe/api-tests.js';
import type { GeneratedPlan } from './qe/generate.js';
import type { LoadStage } from './qe/performance.js';

export type { AgentRun, Span } from './agent/graph.js';
export type { AgentRelease, ReleaseId } from './agent/releases.js';
export type { GateCheck, GateReport } from './evaluation/gate.js';
export type { CaseResult, JudgeCalibration } from './evaluation/runner.js';
export type { MonitorReport, MonitorWindow } from './production/monitor.js';
export type { BrowserRun } from './qe/browser.js';
export type { ShopBuild } from './qe/shop.js';

export interface Overview {
  mode: 'simulated' | 'live';
  releases: AgentRelease[];
  policy: typeof GATE_POLICY;
  dataset: { version: string; cases: number };
  budget: { spentUsd: number; limitUsd: number };
  builds: { id: string; label: string }[];
}
export type GateSummary = Pick<GateReport, 'id' | 'startedAt' | 'baseline' | 'candidate' | 'verdict' | 'status'>;
export type PlanResponse = GeneratedPlan & { code: string };
export interface ApiTestReport {
  results: ApiTestResult[];
}
export interface LoadReport {
  targetMs: number;
  stages: LoadStage[];
}
export interface DatasetView {
  customers: number;
  orders: number;
  sample: CustomerRow[];
  quality: DataQuality;
  totals: number[];
}
export interface DataReport {
  sensitive: SensitiveColumn[];
  source: DatasetView;
  masked: DatasetView;
  synthetic: DatasetView;
  csv: { customers: string; orders: string };
}
