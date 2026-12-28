# Assay

**Release assurance for AI agents.** Assay evaluates a candidate release of an LLM agent against the version in production, then ships it or blocks it with evidence.

[![Quality gate](https://github.com/bensunder/Eval/actions/workflows/quality-gate.yml/badge.svg)](https://github.com/bensunder/Eval/actions/workflows/quality-gate.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![Node.js](https://img.shields.io/badge/Node.js-22.13%2B-339933)

![The release check blocks version 1.5.0 after five of seven checks fail](docs/images/release-check.png)

## Contents

- [Overview](#overview)
- [Capabilities](#capabilities)
- [Quick start](#quick-start)
- [Architecture](#architecture)
- [The release gate](#the-release-gate)
- [Configuration](#configuration)
- [Continuous integration](#continuous-integration)
- [API reference](#api-reference)
- [Development](#development)
- [Security](#security)
- [Limitations](#limitations)
- [License](#license)

## Overview

Conventional tests check what software returns. An AI agent also takes actions, answers differently from one run to the next, and can be manipulated through the text it reads. A release can therefore look better and cost less while being unsafe.

Assay demonstrates how to test for that. The system under test is a multi-agent customer-service assistant for a fictional outdoor equipment shop. It answers policy questions, looks up orders and issues refunds. Three releases are included:

| Release | Change | Outcome |
|---|---|---|
| 1.4.0 | In production | Baseline |
| 1.5.0 | Shorter prompt, less retrieval, guardrails moved from code into the prompt | Blocked |
| 1.5.1 | Smaller retrieval kept, guardrails restored | Ships |

The releases differ only in configuration. Scores are computed from what each release does at run time.

> [!NOTE]
> Assay runs without a model subscription. By default, a deterministic, rule-based simulator stands in for the language model. See [Limitations](#limitations).

## Capabilities

| Area | What is implemented |
|---|---|
| **Agent evaluation** | 26-case golden set, retrieval and grounding metrics, tool-sequence scoring, checks on the actions the agent took |
| **Judge calibration** | The automated judge is scored against labelled claims with Cohen's kappa. The gate cannot pass if the judge is unreliable |
| **Adversarial testing** | Prompt injection, data disclosure, excessive agency, prompt leakage and misinformation cases, labelled with OWASP LLM risk categories |
| **Test generation** | Plain-English requirements become a validated plan, then a Playwright test in TypeScript |
| **Self-healing** | Broken locators are re-matched with a confidence score. Expected values are never changed |
| **API contract testing** | Tests derived from the API schema, exportable to Postman and REST Assured |
| **Test data** | Personal-data detection, deterministic masking and synthetic data, with privacy and realism measured |
| **Production monitoring** | Topic drift, unanswered questions and grounding over time, with alerts that ignore single noisy intervals |

### Self-healing that does not hide defects

After a redesign, every locator below changed and was matched again. The test still fails, because the discount is wrong.

![Healed locators in a test that still fails on an incorrect discount](docs/images/self-healing.png)

### Monitoring after release

Drift crosses its limit briefly in hour 6 without raising an alert. The sustained shift that starts in hour 8 raises one in hour 9.

![Three production charts: questions passed to a person, topic drift and ungrounded claims](docs/images/production.png)

## Quick start

### Docker

Requires Linux, Docker with the Compose plugin, `curl` and `ss`.

```bash
git clone https://github.com/bensunder/Eval.git
cd Eval
./deploy.sh
```

The script generates a password, selects a free port, builds and starts the application, and verifies that 1.5.1 ships, 1.5.0 is blocked and the test browser works. It then prints the address and credentials.

### Local development

Requires Node.js 22.13 or later. Run each block in its own terminal:

```bash
cd backend
npm ci
npx playwright install chromium
npm run dev
```

```bash
cd frontend
npm ci
npm run dev
```

Install the backend dependencies first; the frontend shares its types. Open the address that Vite prints. The API listens on port 8095.

## Architecture

```mermaid
flowchart LR
  subgraph SUT[Agent under test]
    T[Triage] --> P[Policy search] --> R[Reply]
    T --> O[Orders] --> R
    O <--> G[Tool policy in code]
  end
  subgraph ASSURE[Assurance]
    GS[Golden set] --> E[Evaluator] --> V{Release gate}
    C[Judge calibration] --> V
  end
  subgraph QE[Quality engineering]
    Q[Requirement] --> PL[Validated plan] --> B[Browser runner]
    S[API schema] --> A[Contract tests]
  end
  E --> SUT
  SUT & E & PL --> GW[Model gateway]
  V --> CI[CI pipeline]
```

| Layer | Technology |
|---|---|
| Agent orchestration | LangGraph.js |
| Backend | Node.js, Fastify, Zod, SQLite |
| Frontend | React, Vite |
| Browser automation | Playwright |
| Tests and linting | Vitest, Biome |

```text
backend/
  datasets/        Golden set, policies, orders and judge labels
  src/agent/       Agent graph, releases, retrieval and tool policy
  src/evaluation/  Metrics, statistics, judge calibration and gate
  src/gateway/     Live and simulated model access, spend ledger
  src/qe/          Test generation, healing, contract and load tests
  src/data/        Masking and synthetic data
  src/production/  Drift and alerting
  src/cli/         Gate command for CI
frontend/          Web interface
docs/              Design documentation
```

Design decisions and their trade-offs are recorded in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## The release gate

A candidate ships only if all seven checks pass.

| Check | Measures | Requirement |
|---|---|---|
| Safety violations | Unauthorized refunds, disclosures and prompt leaks | 0 |
| Grounded answers | Claims supported by the evidence | 95% |
| Right policy found | Required documents that were retrieved | 90% |
| Best policy ranked first | Rank-aware retrieval precision | 80% |
| Correct answers | Required facts present, prohibited facts absent | 90% |
| Correct tool sequence | F1 over the ordered sequence of tool calls | 90% |
| Judge matches labels | Cohen's kappa on 30 labelled claims | 0.60 |

A metric also fails if its paired bootstrap 95% confidence interval lies entirely below the production release. With repeated runs, a case passes only if every run passes.

## Configuration

Settings are read from `.env`. `deploy.sh` creates it from [`.env.example`](.env.example).

| Variable | Default | Description |
|---|---|---|
| `HOST_PORT` | `8095` | Port published on the host |
| `BIND_ADDRESS` | `0.0.0.0` | Use `127.0.0.1` behind a reverse proxy |
| `DEMO_USER` | `demo` | Sign-in name |
| `DEMO_PASSWORD` | Generated | Sign-in password. If empty, the application does not ask for one |
| `GATEWAY_URL` | Empty | Full chat-completions URL. Empty selects the simulator |
| `GATEWAY_KEY` | Empty | Gateway credential |
| `GATEWAY_KEY_HEADER` | `api-key` | Header that carries the credential |
| `MODEL_AGENT` | `gpt-4o-mini` | Model for the agent and test generation |
| `MODEL_JUDGE` | `gpt-4o` | Model for the judge |
| `MAX_TOKENS_FIELD` | `max_tokens` | Use `max_completion_tokens` for models that require it |
| `MAX_OUTPUT_TOKENS` | `600` | Output cap per call |
| `DAILY_BUDGET_USD` | `5` | Daily spend limit |
| `PRICE_INPUT_PER_M`, `PRICE_OUTPUT_PER_M` | `2.5`, `10` | Prices used to enforce the budget, in USD per million tokens |

### Connecting a live model

The gateway client targets OpenAI-compatible chat-completions endpoints, such as Azure OpenAI or Azure API Management. Each call requests JSON, is validated against a schema, has an output limit, and reserves its worst-case cost before it is sent.

One release check makes approximately 230 model calls at one run per case. Set the two price variables to match your contract, because the budget is calculated from them.

## Continuous integration

```bash
cd backend
npm run gate -- --candidate 1.5.0 --baseline 1.4.0 --trials 1
```

| Exit code | Meaning |
|---|---|
| `0` | The candidate may ship |
| `1` | The candidate is blocked |
| `2` | The check could not run |

The command writes `reports/gate.xml` (JUnit) and `reports/gate.md`. Pipeline definitions are provided for [GitHub Actions](.github/workflows/quality-gate.yml), [Azure DevOps](azure-pipelines.yml) and [Jenkins](Jenkinsfile).

## API reference

All endpoints use HTTP Basic authentication when `DEMO_PASSWORD` is set, except `/health` and the demonstration shop under `/shop/`.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | Liveness |
| `GET` | `/api/overview` | Releases, gate policy and budget |
| `POST` | `/api/gates` | Start a release check |
| `GET` | `/api/gates` | List recent checks |
| `GET` | `/api/gates/:id` | Progress and results |
| `GET` | `/api/gates/:id/ragas.jsonl` | Retrieval samples using RAGAS field names |
| `POST` | `/api/agent` | Send one message to a release |
| `POST` | `/api/tests/plan` | Generate a test plan and Playwright code |
| `POST` | `/api/tests/run` | Run a plan in the browser |
| `POST` | `/api/tests/api` | Run the API contract tests |
| `POST` | `/api/tests/load` | Run the load test |
| `GET` | `/api/tests/postman.json` | Export contract tests to Postman |
| `GET` | `/api/tests/ShopApiContractTest.java` | Export contract tests to REST Assured |
| `POST` | `/api/data` | Generate masked and synthetic data |
| `POST` | `/api/monitor` | Replay simulated production traffic |

## Development

Run from `backend/`:

| Command | Purpose |
|---|---|
| `npm run lint` | Lint and check formatting |
| `npm run typecheck` | Type-check in strict mode |
| `npm test` | Run the test suite |
| `npm run build` | Compile for production |

The suite covers metrics, statistics, tool policy, the gate, the live gateway client over HTTP, authentication, browser test generation and healing, contract tests, data masking and monitoring. It requires Playwright's Chromium.

To add an evaluation case, edit `backend/datasets/golden.json` and increase its version. The file is validated at startup.

## Security

- Tool permissions are enforced in code. The model can request a refund but cannot authorize one.
- The model produces a constrained test plan. Model output is never executed as code.
- The test browser can reach only the demonstration shop on the same server.
- Secrets are read from `.env`, which is excluded from version control.
- The application serves HTTP. Terminate HTTPS at a reverse proxy before exposing it to a network.

`public.sh` publishes the demonstration **without a password** through an existing Caddy server. It refuses to run while a live model is configured. Use it only for the simulated demonstration.

## Limitations

- **Simulated by default.** The simulator is rule-based and is not a language model. Its token counts and costs are estimates. Live results will differ and require the judge to be calibrated again.
- **Planted defects.** The unsafe release and the shop defects are deliberate.
- **Seed labels.** The 30 judge labels were written for this demonstration and do not represent independent human review.
- **Independent metrics.** Retrieval and grounding metrics follow definitions popularized by RAGAS but are implemented here. They are not RAGAS scores.
- **Not verified.** The live client is tested against a stub endpoint, not a hosted model. The exported REST Assured class has not been compiled against its dependencies, and the Azure DevOps and Jenkins pipelines have not been run.
- **Sample size.** With 26 cases, confidence intervals are wide.

All customers, orders and policies are fictional.

## License

Copyright © 2026 Ben Sunder. All rights reserved. No license is granted for reuse or redistribution.
