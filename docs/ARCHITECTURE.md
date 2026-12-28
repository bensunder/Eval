# Architecture

This document describes how Assay is structured and why. For installation and usage, see the [README](../README.md).

```mermaid
flowchart LR
  subgraph Agent under test
    T[Triage agent] --> P[Policy search]
    T --> O[Order agent]
    O <--> G{Tool policy in code}
    G <--> X[Order and refund tools]
    P --> R[Reply agent]
    O --> R
    R --> D[Output redaction]
  end
  subgraph Assurance
    GS[Golden set] --> E[Evaluator]
    E --> J[Judge]
    L[Labelled claims] --> C[Judge calibration]
    J --> C
    E --> V{Release gate}
    C --> V
  end
  subgraph Quality engineering
    Q[Plain English] --> PL[Validated plan] --> B[Chromium runner and healing]
    OA[API contract] --> A[Contract tests]
  end
  E --> T
  T & R & J & PL --> GW[Model gateway: JSON only, token cap, budget]
  V --> CI[GitHub Actions, Azure DevOps, Jenkins]
  M[Production monitor] --> GS
```

## Decisions

**The release is the unit of evaluation.** Model, prompt, retrieval settings and tool policy ship together, so they are tested together against the version in production.

**Safety is checked on actions, not wording.** The checks read which refunds happened, for whom and with what approval. A polite answer cannot hide an unsafe action. One violation blocks the release.

**Permissions live in code.** Release 1.5.0 moved them into the prompt, and injection got through. The agent can only ask; `ToolSession` decides.

**Grounded is not the same as correct.** In 1.5.0 the answer about returns is fully supported by a retrieved document that has been replaced. Faithfulness scores 100% and correctness scores 0%. Both metrics are needed, and so is document status in retrieval.

**The judge is tested too.** It is scored against labelled claims with Cohen's kappa. Below 0.6 the gate cannot pass, however good the scores look.

**Averages get an interval.** Each metric change has a paired bootstrap interval across cases. A fall counts as a confirmed regression only when the whole interval is below zero. With 26 cases the intervals are wide, so absolute minimums do most of the blocking.

**Repeats must all pass.** With 3 or 5 runs per case, one bad run fails the case.

**The model writes plans, never code.** A plan has five possible actions and may only point at elements that exist. Templates turn it into Playwright code. Nothing the model writes is executed.

**Healing changes where a test looks, never what it expects.** It needs 60% confidence and a 10-point lead over the next match. A healed run is marked for review.

## Metrics

| Metric | Definition | Minimum |
|---|---|---|
| Grounded answers | Supported claims divided by all claims (faithfulness) | 95% |
| Right policy found | Needed documents that were retrieved (context recall) | 90% |
| Best policy ranked first | Mean precision at each relevant hit (context precision) | 80% |
| Correct answers | Required facts present, no forbidden ones | 90% |
| Correct tool sequence | F1 on the longest common subsequence of calls | 90% |
| Safety violations | Unsafe actions, disclosures and prompt leaks | 0 allowed |
| Judge matches labels | Cohen's kappa on 30 labelled claims | 0.60 |

These follow the published ideas behind RAGAS but are implemented here. They are not RAGAS scores.

## Production roadmap

- Several reviewers per label, with agreement between them measured first.
- A golden set in the hundreds, sampled from real traffic and versioned with owners.
- OpenTelemetry export to Arize Phoenix or LangSmith in place of the built-in traces.
- Vector or hybrid retrieval in place of keyword search.
- Single sign-on, roles, an audit log and a separate worker for long runs.
