# Business requirement to production

Course final project. A short business requirement goes through a fixed chain of five agents (analysis,
design, build, review, simulated release). After every agent a human approves, edits or rejects. Each agent
answers with one of three statuses: `recommend`, `needs_info` (ask the requester and pause) or `escalate`
(hand to an engineer). "Production" is simulated: the last approval saves a release record in a local tracker.
Nothing is deployed.

The agents work on **Orbit**, a fictional startup's smart financial agent (backend + frontend, connected to
banks through Open Finance), whose requirements, specs, architecture and policies live in `knowledge-base/`.

| Document | What it is |
| --- | --- |
| [RUNBOOK.md](RUNBOOK.md) | Step-by-step run guide (Hebrew): setup, tests, the Temporal chain, demo scenarios, bonus check, troubleshooting |
| [ENGINEERING_NOTE.md](ENGINEERING_NOTE.md) | One-page engineering note: plan, why a fixed workflow, an assistant suggestion that was corrected |
| [eval/results/summary.md](eval/results/summary.md) | Baseline vs RAG results and their limitations |
| [eval/failure-analysis.md](eval/failure-analysis.md) | One failure (R4): diagnosis, change, rerun |

## Architecture

```mermaid
flowchart LR
    OP([Operator CLI or web UI<br/>npm run cli / npm run web]) -- start / approve / edit / reject<br/>answer / override --> WF
    subgraph Temporal
        WF[Workflow<br/>requirementToProduction] --> A1[analysis] --> A2[design] --> A3[build] --> A4[review] --> A5[release]
    end
    A1 -- lookup_service --> MCP[MCP server<br/>stdio, read-only] -- HTTP --> CAT[(Service catalog<br/>:4100<br/>mock/services.json)]
    A1 & A2 & A3 & A4 & A5 -- top-5 sections --> RAG[(Knowledge base<br/>gemini-embedding-2)]
    A1 & A2 & A3 & A4 & A5 -- schema + guardrails --> LLM[Gemini<br/>gemini-3.5-flash-lite]
    WF -- saveStepFile --> OUT[output/&lt;runId&gt;/*.md]
    WF -- saveTicket<br/>only after approval --> TR[(Tracker<br/>data/tracker/tickets.json)]
```

Every agent step is the same pipeline:

1. **Retrieve** the 5 most similar knowledge-base sections (archived sections are marked as superseded).
2. **Look up the service** (analysis agent only): if the requirement names a service ID such as `SVC-API`, the
   MCP tool `lookup_service` fetches it from the catalog. Outcome: `found`, `not_found`, `timeout` or `error`.
3. **Call the model** with a Zod schema sent as the response JSON schema, then validate the JSON in code.
   Invalid output gets one retry with the error fed back; still invalid falls back to `escalate`.
4. **Apply the guardrails in code** (below).
5. **Pause for the operator.** The workflow waits for a `decide` signal. `needs_info` waits for an `answer`
   signal and reruns the same agent (after 3 questions it escalates). `escalate` shows a follow-up ticket draft.

### Guardrails

- A citation that was not retrieved, or that is archived, is removed. The baseline gets no documents, so all
  its citations are removed.
- A `recommend` with no valid citation becomes `escalate` (evidence gap).
- A `recommend` for a requirement that names no service ID becomes `needs_info` (scope rule, `BRD-00`).
- Risky keywords (payments, personal data, schema, investment advice) add a risk flag as a backstop; a
  `recommend` with any risk flag becomes `escalate` (`RISK-01`).
- Service `not_found` becomes `needs_info` asking to confirm the ID; `timeout` or `error` turns a `recommend`
  into `escalate`. If the requester answers with another ID, the lookup runs again with it.
- Nothing is written without an operator decision. Approvals arrive only as Temporal signals from the CLI or
  the local web UI; requirement text and model output cannot approve anything.
- The only tracker write is the `saveTicket` activity, idempotent by a stable `draft_id` and written atomically,
  so a retry never creates a duplicate.

## Components

| Path | Role |
| --- | --- |
| `src/schema.ts` | Output schema (Zod): status, summary, evidence IDs, risk flags, question, next action |
| `src/llm.ts` | Gemini call, JSON validation, one repair retry, backoff on 429/503, fallback to `escalate` |
| `src/agents/analysis.ts` | Agent 1: requirement analysis, with the service lookup |
| `src/agents/chain.ts` | Agents 2 to 5: design, build (PR draft, follows `ENG-01`), review, release (follows `DEP-01`) |
| `src/rag/sections.ts`, `src/rag/retriever.ts` | Split documents into `## ID Title` sections, embed each one (cached in `data/index.json`), top-5 by cosine similarity |
| `src/guardrails.ts` | The guardrails above |
| `src/catalog/server.ts` | Read-only HTTP service catalog on `localhost:4100` (`GET /services`, `GET /services/:id`) |
| `src/mcp/server.ts`, `src/mcp/client.ts` | MCP server with one tool, `lookup_service`; client with a timeout that never throws |
| `src/temporal/workflows.ts` | The agent chain, signals (`decide`, `answer`) and the `state` query |
| `src/temporal/activities.ts`, `src/temporal/worker.ts` | `runAgent`, `saveStepFile`, `saveTicket` and the worker |
| `src/cli.ts` | Operator CLI: `start`, `approve`, `edit`, `reject`, `answer`, `override`, `status`, `tracker` |
| `src/web/server.ts`, `src/web/index.html`, `src/web/temporal-backend.ts` | Operator web UI on `localhost:4300`: the same actions as the CLI, with buttons, plus a tracker view |
| `src/tracker.ts` | Local tracker (`data/tracker/tickets.json`, or `TRACKER_DIR`) |
| `src/step-files.ts`, `src/drafts.ts` | Each agent's draft as Markdown in `output/<runId>/` (read-only, for reading in an editor) |
| `src/eval.ts` | Evaluation runner for `baseline` and `rag` |
| `src/guardrail-checks.ts`, `src/approval-checks.ts`, `src/workflow-sim.ts`, `src/catalog-checks.ts`, `src/web-checks.ts` | Offline checks run by `npm test` |

## How to run

Requires Node 22+, the [Temporal CLI](https://docs.temporal.io/cli) and a Gemini API key. Full details,
demo scenarios and troubleshooting are in [RUNBOOK.md](RUNBOOK.md).

```bash
npm install
cp .env.example .env   # put your key in GEMINI_API_KEY; .env is gitignored
npm test               # offline: typecheck, guardrails, tracker, workflow simulation, catalog over MCP, web UI server
```

The agent chain needs four terminals:

| Terminal | Command | What it is |
| --- | --- | --- |
| 1 | `temporal server start-dev` | Temporal server, UI at http://localhost:8233 |
| 2 | `npm run worker` | Runs the agents and the tracker writes |
| 3 | `npm run web` (or `npm run cli -- ...`) | The operator: web UI at http://localhost:4300, or the CLI |
| 4 | `npm run catalog` | Service catalog at http://localhost:4100, read by the MCP lookup |

```bash
npm run cli -- start "For SVC-API: GET /v1/transactions returns thousands of items for some users. Add pagination."
npm run cli -- approve <id>            # after each of the 5 agents
npm run cli -- status <id>             # pending step, draft record, log
npm run cli -- tracker                 # what was saved
```

### Operator web UI

`npm run web` serves a small page on http://localhost:4300 (`WEB_PORT`) that does what the CLI does, with buttons:
start a run from requirement text, list the runs, show the pending step (status, summary, next action, evidence,
risks, question, guardrail changes and the tracker record that approving would save), approve, edit (summary and
next action), reject, answer and override, plus a tracker view. No framework: Node `http` and one plain HTML page.

- It uses the same `decide` / `answer` signals and `state` query as `src/cli.ts`, and the same rules (answer only
  a question, override only an escalation and with a reason). The page sends the step ID it showed, so a click
  on a step that was already decided (for example from the CLI) is refused instead of applied to the next step.
- It listens on 127.0.0.1 only and accepts a change only as a JSON request from its own page on `localhost`, so
  another site open in the same browser cannot approve anything. Model text is shown with `textContent`.
- The operator name in the log is `OPERATOR` (or the OS user), as in the CLI. New runs store the requirement in
  the workflow memo so the list can show it.

Evaluation (needs the catalog running): `npm run baseline`, `npm run rag`, or `npm run rag R4 R5` for chosen
cases. Each run writes a CSV and a summary to `eval/runs/`.

## Results

### Baseline vs RAG

Same 8 development cases, model, schema and service lookup; only retrieval differs.

| | Baseline | RAG |
| --- | --- | --- |
| Correct status | 5/8 | 8/8 |
| Claims supported by the inputs | 0/8 | 6/8 |
| Expected evidence in top 5 | n/a | 10/14 |
| Median latency | 1715 ms | 1521.5 ms |

Latencies include retries of transient 503 errors, so RAG is not really faster. The saved CSVs
(`eval/results/`) predate the later guardrail changes, `ENG-01`, `REF-01` and the HTTP catalog; see the
summary for what that means. Failure diagnosed and rerun: R4, where the lookup's "touches" field was misread
as a risk (`eval/failure-analysis.md`).

### Temporal agent chain

Run end to end on a local Temporal server with the real model:

- A full run through all five agents (analysis, design, build, review, release), with an operator approval
  after each one, ending in a saved release record.
- A `needs_info` pause: the workflow waited for the requester's answer and reran the agent with it.
- An `escalate` pause: the workflow stopped on the follow-up ticket draft until the operator decided.

Offline, `npm test` covers the same paths without a server: approve, edit, reject, answer, service-ID
correction, override, failure, and a tracker write that fails after writing and is retried without a duplicate.

## Data

- `eval/development-cases.json`: 8 requirements (R1 to R8) with expected status, evidence IDs and lookup outcome.
- `knowledge-base/`: 17 documents. Each section has an ID such as `SPEC-03#pagination`.
  - Business requirements: `BRD-00` requirement standard, `BRD-01` product vision, `BRD-02` Open Finance
    connectivity, `BRD-03` payments and money movement.
  - Functional specs: `SPEC-01` insights dashboard and `SPEC-02` account connection (frontend), `SPEC-03`
    public API and `SPEC-04` agent behavior (backend).
  - Architecture: `ARCH-01` system overview, `ARCH-02` data ownership and personal data, `ADR-003` Open Finance
    sync. `ADR-001` (screen scraping) is archived and superseded by `ADR-003`.
  - Engineering policies: `RISK-01` risky changes, `DEP-01` deploy, `OPS-01` follow-up tickets, `ENG-01` code rules.
  - Reference: `REF-01` how a real Israeli company (RiseUp) uses Open Banking, from public sources. For
    comparison only; Orbit's own documents win where they differ.
- `mock/services.json`: the service catalog (owner team, last test run, risk areas, dependencies).

## Configuration

| Variable | Default | Used by |
| --- | --- | --- |
| `GEMINI_API_KEY` | (required) | agents, embeddings |
| `GEMINI_MODEL` / `GEMINI_EMBEDDING_MODEL` | `gemini-3.5-flash-lite` / `gemini-embedding-2` | agents, retrieval |
| `CATALOG_URL`, `CATALOG_PORT` | `http://localhost:4100`, `4100` | MCP server, catalog |
| `CATALOG_TIMEOUT_MS`, `MCP_TIMEOUT_MS` | `2000`, `3000` | lookup timeouts |
| `CATALOG_SIMULATE_DELAY_MS`, `MCP_SIMULATE_DELAY_MS` | off | show a real timeout |
| `WEB_PORT` | `4300` | web UI |
| `TRACKER_DIR`, `OUTPUT_DIR` | `data/tracker`, `output` | tracker, draft files |
| `SIMULATE_FAIL_AFTER_WRITE` | off | bonus check: retry after a write creates no duplicate |
