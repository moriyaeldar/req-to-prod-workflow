# Functional spec (frontend): insights dashboard

Document ID: SPEC-01
Type: functional specification
System: frontend (SVC-WEB)
Status: current

## SPEC-01#layout Layout

The insights dashboard shows a monthly cashflow chart (income against spending), the top 5 spending categories, and the agent's three latest insights as cards.

## SPEC-01#export Export

The backend already serves GET /v1/cashflow/export?month=yyyy-mm&format=csv. A download button on the dashboard calls this endpoint; it needs no backend or schema change. The file name is cashflow-<yyyy-mm>.csv.
