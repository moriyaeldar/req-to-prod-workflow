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
  retry with the validation error fed back. If it is still invalid, the result falls back to
  `escalate` so a human takes over.
- `src/agents/analysis.ts` is agent 1 (requirement analysis).
- `src/baseline.ts` is the evaluation runner. The expected answers stay in the runner; the agent
  sees only the requirement text.

## Data

- `eval/development-cases.json`: development requirements with expected status and evidence IDs
  (3 draft cases for now; 8 planned).
- `knowledge-base/`: architecture docs, code rules, ADRs and deploy procedures (to be written).
- `mock/`: services and projects data for the read-only MCP lookup (to be written).
