# Failure analysis: R4 escalated instead of recommended

**Requirement (R4):** "For SVC-OPENFIN: refresh every connected account's transactions each night."
**Expected:** `recommend`, citing `ADR-003#decision` and `BRD-02#data-freshness`.

## Before

After the MCP service lookup was added to the analysis agent, the RAG run went from correct to wrong on R4:

```
=== R4 [rag]
expected recommend | got escalate | WRONG
retrieved: BRD-02#data-freshness, ADR-003#decision, ARCH-01#integration, SPEC-03#endpoints, ARCH-01#systems
expected evidence in top 5: 2/2
service lookup: SVC-OPENFIN found
cited: BRD-02#data-freshness, ADR-003#decision, ARCH-01#integration, ARCH-01#systems
next: Review the requirement with the security and data teams due to database and security involvement.
```

## Diagnosis

Retrieval was fine: both expected sections were in the top 5, and the archived `ADR-001` (screen scraping)
was not cited. The problem was the lookup result. The catalog entry for SVC-OPENFIN has
`"touches": ["security", "db"]`, which describes what the service owns in general. The model read it as
"this requirement changes security and the database", set those risk flags, and the risk guardrail then
turned the answer into `escalate`. A nightly sync on the job runner changes neither.

## Change

One added rule in the analysis prompt (`src/agents/analysis.ts`):

> The service lookup's "touches" field lists the risky areas a service owns in general. It is not evidence
> that this requirement changes them. Flag a risk only when the requirement itself changes a schema,
> permissions or personal-data access, money movement, or advice, as RISK-01 defines.

## After

```
=== R4 [rag]
expected recommend | got recommend | correct
expected evidence in top 5: 2/2
next: Proceed to design the scheduled job configuration for SVC-OPENFIN on the shared job runner.
```

The full rerun gave RAG 8/8 correct statuses (R3, R6 and R8, which do touch risky areas, still escalate).
Results: `eval/results/rag.csv`.
