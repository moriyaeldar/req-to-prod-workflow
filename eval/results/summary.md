# Evaluation summary

Same 8 development cases, same model (`gemini-3.5-flash-lite`), same output schema and the same MCP service lookup
in both runs. Only retrieval differs. Source: `baseline.csv` and `rag.csv` in this folder.

| | Baseline (no documents) | RAG (top-5 sections) |
| --- | --- | --- |
| Correct status | 5/8 | 8/8 |
| Claims supported by the inputs | 0/8 | 6/8 |
| Expected evidence retrieved in top 5 | n/a | 10/14 |
| Median latency | 1715 ms | 1521.5 ms |

- **Supported** means: every ID the model cited (before the guardrails removed any) was in its input, and at
  least one is an expected evidence section. The baseline gets no documents, so it is never supported. RAG R2
  and R5 got the right status but cited `BRD-01#vision`, which does not support it, so they count as unsupported.
  This column was recomputed from the saved citations with this definition. That run's guardrails removed no
  citation (its notes list none), so the saved citations are the model's own. `removed_citations` and
  `api_retries` were not recorded in that run and are left empty.
- **Which code:** these are the last full runs (commit `815776a`), made before the guardrail changes of the code
  review (baseline citation removal, service-ID rule, keyword backstop). `npm run guardrail-checks` shows the
  backstop flags none of the cases expected to be `recommend`, so no status should change; rerun
  `npm run baseline` and `npm run rag` to refresh both files.
- **Latency** is measured per case from the start of retrieval to the end of the guardrails, and includes
  retries of transient API errors (503 overload). Four of the 16 runs took 8 to 12 seconds because of those
  retries, so the two medians are close and RAG is not really faster. New runs record `api_retries` per case.
- **Retrieval misses:** `BRD-00#acceptance-criteria` (R2), `BRD-00#scope` (R5), `RISK-01#security` (R6) and
  `DEP-01#feature-flags` (R1) were not in the top 5. The statuses were still right thanks to the model and the
  guardrails, not thanks to that evidence. A known limitation; a larger k or always including the policy
  documents would be the next step.
- **Before ENG-01:** these saved runs predate `ENG-01` (code rules, the 16th document) and the `dependencies`
  field in `mock/services.json`, so a rerun is needed to reflect them.
- Failure diagnosed and rerun: R4, see `../failure-analysis.md`.
