# Engineering note

## Initial plan

Take the support-triage architecture from the assignment and apply it to a different input: a short business
requirement instead of a support case. The same building blocks stay: a schema-validated LLM call (baseline),
retrieval over a small knowledge base with section citations (RAG), a read-only MCP lookup, a human approval
step before the only write, and an evaluation of baseline against RAG on fixed cases.

The knowledge base documents a fictional product, Orbit (a smart financial agent with a backend and a
frontend, connected to banks through Open Finance): business requirements, functional specs, architecture,
ADRs (one archived) and engineering policies (risky changes, deploy, follow-up tickets). Eight development
requirements (R1 to R8) cover the three statuses, the archived document, an unknown service and risky areas.

Order of work: baseline, then RAG, then MCP lookup and guardrails, then tracker and approval, then the
evaluation and one failure analysis, and last the Temporal agent chain (bonus).

## Why a fixed workflow and not an autonomous agent

- The steps are known in advance (analysis, design, build, review, release), so a fixed chain is simpler to
  test and to explain than an agent that chooses its own tools.
- Every step must stop for a human decision. A workflow makes that pause explicit and durable: Temporal keeps
  the pending step through a worker restart, and approvals arrive only as signals from the operator (CLI or the local web UI).
- The model never decides anything alone: its output is validated against a schema, then checked in code
  (citations must be retrieved and current, a recommend without evidence or with a risk flag becomes escalate,
  an unknown service becomes needs_info). Only then does a human approve, edit or reject.
- The only write (the tracker) is one activity keyed by a stable draft ID, so a retry cannot create a duplicate.

## A coding-assistant suggestion I checked and corrected

The assistant first embedded all knowledge-base sections in one batched call, assuming the embeddings API
returns one vector per input. I checked the response and `gemini-embedding-2` returned a single embedding for
the whole call, so every section would have received the same vector and retrieval would have been meaningless.
The fix was to embed each section separately and cache the vectors by a hash of the section text
(`src/rag/retriever.ts`), so only changed sections are embedded again.

A second example came from reviewing the Temporal workflow the assistant wrote, before running it: after a
decision the workflow left its phase as `waiting`, so the CLI printed a stale state after every approval and the
tracker could look empty right after approving. A code review caught it and the workflow now marks itself
`running` as soon as a decision arrives (`src/temporal/workflows.ts`). The fix is covered by an offline
simulation of the approve, answer, override, reject and failure paths (`npm run workflow-sim`).

## What I would do next

Measure retrieval recall on held-out cases and improve it (larger k, or always including the policy
documents), run each evaluation more than once to separate model latency from retry waits, and add a
real code-review step on the build agent's output.
