# Business requirement to production

Course final project: a workflow that takes a short business requirement through a chain of agents
(analysis, design, build, review, simulated release), with a human approving, editing or rejecting
after every agent. Each agent returns one of three statuses: `recommend`, `needs_info` or `escalate`.

Baseline, RAG, MCP lookup, guardrails, tracker with approval, evaluation and the Temporal agent chain are
built. Engineering note: [ENGINEERING_NOTE.md](ENGINEERING_NOTE.md). Results: [eval/results/summary.md](eval/results/summary.md).

## Setup

Requires Node 22+.

```bash
npm install
cp .env.example .env   # then put your Gemini API key in GEMINI_API_KEY
```

`.env` is gitignored. Never commit the key.

## Run

```bash
npm run baseline          # all development cases, no documents
npm run rag               # all development cases, with retrieved documents
npm run rag R4 R5         # selected cases
npm run approval-checks   # tracker checks (0, 1, 0, 1, plus a failure after the write), no API key needed
npm run approval-checks -- --live   # same, but the R3 escalation comes from the model
npm run guardrail-checks  # offline checks of the guardrails and service-ID parsing
npm run workflow-sim      # offline simulation of the workflow's decisions (no Temporal server)
npm run web-checks        # offline checks of the web UI's server (no Temporal server)
npm test                  # typecheck + all the offline checks
```

Step-by-step run guide (Hebrew): [RUNBOOK.md](RUNBOOK.md). Running the agent chain needs a local Temporal server
([Temporal CLI](https://docs.temporal.io/cli)):

```bash
temporal server start-dev            # terminal 1
npm run worker                       # terminal 2
npm run cli -- start "For SVC-API: GET /v1/transactions returns thousands of items. Add pagination."
npm run cli -- approve <workflow-id> # or: edit <id> "<new summary>", reject <id> "<reason>", answer <id> "<text>",
                                     #     override <id> "<reason>" (continue past an escalation)
npm run cli -- status <workflow-id>
npm run cli -- tracker
npm run typecheck
```

Instead of the CLI, the operator can use the local web UI (same signals and query as the CLI):

```bash
npm run web                          # then open http://localhost:4300
```

Each evaluation run prints the validated result per case and writes a CSV and a summary (correct statuses,
supported claims, retrieval recall, median latency) to `eval/runs/`.

## How the baseline works

- `src/schema.ts` defines the output schema with Zod. The same schema is sent to Gemini as the
  response JSON schema.
- `src/llm.ts` calls the model, parses the JSON and validates it in code. Invalid output gets one
  retry with the validation error fed back. Transient API errors (429, 503) are retried
  with backoff separately. If it is still invalid, the result falls back to
  `escalate` so a human takes over.
- `src/agents/analysis.ts` is agent 1 (requirement analysis).
- `src/eval.ts` is the evaluation runner (`baseline` or `rag`). The expected answers stay in the runner; the agent
  sees only the requirement text.

## How RAG works

- `src/rag/sections.ts` splits every document into its `## ID Title` sections and keeps the
  document's type and status (current or archived) with each section.
- `src/rag/retriever.ts` embeds each section with `gemini-embedding-2` (cached in `data/index.json`,
  re-embedded only when a section changes), embeds the requirement, and returns the top 5 sections
  by cosine similarity.
- The retrieved sections go into the prompt with their ID and status. The prompt says archived
  sections are superseded and must not be cited.
- `src/guardrails.ts` checks the answer in code, for both variants:
  - a citation that was not retrieved, or that is archived, is removed (the baseline gets no documents, so
    any citation it makes is removed); duplicates are removed;
  - with retrieval, a `recommend` with no valid citation becomes `escalate` (evidence gap);
  - a `recommend` for a requirement that names no service ID becomes `needs_info` (BRD-00 scope);
  - risky keywords in the requirement (payments, personal data, schema, investment advice) add a risk flag, as a
    backstop in case the model leaves `risk_flags` empty; a `recommend` with any risk flag becomes `escalate`.

## Service lookup (MCP)

- `src/catalog/server.ts` is a small read-only HTTP service catalog on localhost (`npm run catalog`, port
  `CATALOG_PORT`, default 4100) that serves `mock/services.json`: `GET /services` and `GET /services/:id`
  (404 when unknown). `CATALOG_SIMULATE_DELAY_MS` makes it slow, to show a real timeout.
- `src/mcp/server.ts` is a read-only MCP server (stdio) with one tool, `lookup_service`. It fetches the
  service from the catalog over HTTP (`CATALOG_URL`, default `http://localhost:4100`) with its own
  timeout (`CATALOG_TIMEOUT_MS`, default 2000). A slow catalog gives `timeout`, a catalog that is not
  running gives `error`. `MCP_SIMULATE_DELAY_MS` still slows the MCP server itself.
- `npm run catalog-checks` (part of `npm test`) starts its own catalog and checks found, not_found,
  timeout and catalog down end to end.
- `src/mcp/client.ts` calls it with a timeout (`MCP_TIMEOUT_MS`, default 3000) and never throws: the
  outcome is `found`, `not_found`, `timeout` or `error`.
- The workflow is fixed: if the requirement names a service ID, the analysis agent looks it up. The
  lookup runs the same way in the baseline and RAG runs, so only retrieval differs between them.
- Guardrails: `not_found` turns the result into `needs_info` asking to confirm the service ID (a risky
  `escalate` stays `escalate`); `timeout` or `error` turns a `recommend` into `escalate`.
- If the requester answers with another ID ("I meant SVC-WEB"), the last ID named wins and the lookup runs again.
- The client reconnects if the server process dies, and passes the server no secrets.

## Approval and tracker

- `src/tracker.ts` is the tracker: `data/tracker/tickets.json` (or `TRACKER_DIR`). `saveTicket` is
  idempotent by `draft_id` and writes atomically.
- Nothing is saved until an operator approves through the CLI or the web UI. Requirement text and model output
  cannot approve anything: approvals arrive only as a Temporal signal sent by `npm run cli` or `npm run web`.

## Agent chain (Temporal)

`src/temporal/workflows.ts` runs five agents in order: analysis, design, build, review, release.

- After every agent the workflow waits for the operator's `decide` signal: approve, edit (replace the
  summary) or reject. A decision only counts for the step that is waiting, so a repeated or stale
  signal is ignored. The CLI shows the agent's output, the guardrail changes, and for an escalation or the
  release the full draft record (title, summary, reason, evidence, service) that approving would save.
- `needs_info` pauses the workflow until the requester answers (`answer` signal), then reruns the same
  agent with the answer. After 3 questions for one agent it escalates.
- `escalate` shows a follow-up draft. Approving it saves a follow-up ticket and stops the chain. `override`
  (with a reason) lets the operator continue past the escalation instead; it is logged.
- If an agent step fails after its retries (for example retrieval cannot reach the embeddings API), the run
  stops cleanly with the error in its log and nothing is saved. If only the model call fails, the agent's
  fallback result is an `escalate` marked "model fallback" in the log, so a human takes over.
- After the release agent is approved, a release record is saved: this is the simulated production
  step. Nothing is deployed.
- Every agent's draft is also written to `output/<workflowId>/<NN>-<agent>.md` by the `saveStepFile`
  activity (`src/step-files.ts`), once when the step waits and again with the decision. It replaces the
  same file on a retry, never stops the chain if it fails, and approves nothing: it is only for reading
  the drafts (for example the build agent's PR draft) in an editor. `OUTPUT_DIR` changes the folder.
- The only write to the tracker is the `saveTicket` activity, keyed by a stable draft ID, with retries.
  `SIMULATE_FAIL_AFTER_WRITE=1` makes the first attempt fail right after writing, to show that the
  retry creates no duplicate.

## Operator web UI

`npm run web` serves a small page on http://localhost:4300 (`WEB_PORT`) that does what the CLI does, with buttons:
start a run from requirement text, list the runs, show the pending step (status, summary, next action, evidence,
risks, question, guardrail changes and the tracker record that approving would save), approve, edit (summary and
next action), reject, answer and override, plus a tracker view. No framework: `src/web/server.ts` (Node `http`),
`src/web/index.html` (plain JavaScript), `src/web/temporal-backend.ts` (the Temporal client calls).

- It uses the same `decide` / `answer` signals and `state` query as `src/cli.ts`, and the same rules (answer only
  a question, override only an escalation and with a reason). The page sends the step ID it showed, so a click
  on a step that was already decided (for example from the CLI) is refused instead of applied to the next step.
- It listens on 127.0.0.1 only, and accepts a change only as a JSON request from its own page on `localhost`,
  so another site open in the same browser cannot approve anything. Model text is shown with `textContent`.
- The operator name in the log is `OPERATOR` (or the OS user), as in the CLI. New runs store the requirement
  in the workflow memo so the list can show it; the CLI does the same now.
- `npm run web-checks` (part of `npm test`) drives the server over HTTP against the real workflow code with
  Temporal mocked out: start, approve, edit, reject, override, answer, the tracker, and the refused requests.

## Evaluation results

| | Baseline | RAG |
| --- | --- | --- |
| Correct status | 5/8 | 8/8 |
| Claims supported by the inputs | 0/8 | 6/8 |
| Expected evidence in top 5 | n/a | 10/14 |
| Median latency | 1715 ms | 1521.5 ms |

Latencies include retries of transient API errors, so the medians are close and RAG is not really faster.
Details and known limitations: `eval/results/summary.md`.

- `eval/results/baseline.csv` and `eval/results/rag.csv`: the last full runs (made before the code-review
  guardrail changes; see the summary for what that means).
- `eval/failure-analysis.md`: one failure (R4), its diagnosis, the change and the rerun.

## Data

- `eval/development-cases.json`: 8 development requirements (R1 to R8) with expected status,
  evidence IDs and service lookup outcome.
- `knowledge-base/`: 17 documents for **Orbit**, a fictional startup's smart financial agent with a
  backend and a frontend, connected to banks through Open Finance. Each section has an ID such as
  `SPEC-03#pagination`:
  - Business requirements: `BRD-00` requirement standard, `BRD-01` product vision, `BRD-02` Open Finance
    connectivity, `BRD-03` payments and money movement.
  - Functional specifications: `SPEC-01` insights dashboard and `SPEC-02` account connection (frontend),
    `SPEC-03` public API and `SPEC-04` agent behavior (backend).
  - Architecture: `ARCH-01` system overview, `ARCH-02` data ownership and personal data, `ADR-003`
    Open Finance sync. `ADR-001` (screen scraping) is archived and superseded by `ADR-003`.
  - Engineering policies: `RISK-01` risky changes, `DEP-01` deploy, `OPS-01` follow-up tickets,
    `ENG-01` code rules.
  - Reference example: `REF-01` how a real Israeli company (RiseUp) uses Open Banking, from public
    sources. It is for comparison only; Orbit's own documents win where they differ.
- `mock/services.json`: the service catalog behind the read-only MCP lookup (owner team, last test run, risk
  areas it touches and the services it depends on).
