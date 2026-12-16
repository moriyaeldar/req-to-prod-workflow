# Business requirement to production

Course final project: a workflow that takes a short business requirement through a chain of agents
(analysis, design, build, review, simulated release), with a human approving, editing or rejecting
after every agent. Each agent returns one of three statuses: `recommend`, `needs_info` or `escalate`.

Status: **step 1 of 4 (baseline)**. RAG, the MCP lookup, Temporal and the tracker come next.

## Setup

Requires Node 22+.

```bash
npm install
cp .env.example .env   # then put your Gemini API key in GEMINI_API_KEY
```

`.env` is gitignored. Never commit the key.

## Run

```bash
npm run baseline          # all development cases, no documents (baseline)
npm run baseline R1 R3    # selected cases
npm run typecheck
```

Each run prints the validated result per case and writes a CSV to `eval/runs/`.

## How the baseline works

- `src/schema.ts` defines the output schema with Zod. The same schema is sent to Gemini as the
  response JSON schema.
- `src/llm.ts` calls the model, parses the JSON and validates it in code. Invalid output gets one
  retry with the validation error fed back. Transient API errors (429, 503) are retried
  with backoff separately. If it is still invalid, the result falls back to
  `escalate` so a human takes over.
- `src/agents/analysis.ts` is agent 1 (requirement analysis).
- `src/baseline.ts` is the evaluation runner. The expected answers stay in the runner; the agent
  sees only the requirement text.

## Data

- `eval/development-cases.json`: 8 development requirements (R1 to R8) with expected status,
  evidence IDs and service lookup outcome.
- `knowledge-base/`: 14 documents of four types, each section with an ID such as `SPEC-02#pagination`:
  - Business requirements (BRD): `BRD-00` requirement standard, `BRD-01` usage reporting, `BRD-02` payments.
  - Functional specifications: `SPEC-01` reports page, `SPEC-02` notifications API, `SPEC-03` dashboard,
    `SPEC-04` support console.
  - Architecture: `ARCH-01` system overview, `ARCH-02` data ownership, `ADR-003` job runner.
    `ADR-001` (cron) is archived and superseded by `ADR-003`.
  - Engineering policies: `RISK-01` risky changes, `DEP-01` deploy, `OPS-01` follow-up tickets.
- `mock/services.json`: the service catalog behind the read-only MCP lookup.
