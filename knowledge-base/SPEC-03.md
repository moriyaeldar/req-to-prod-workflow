# Functional spec (backend): public API

Document ID: SPEC-03
Type: functional specification
System: backend (SVC-API)
Status: current

## SPEC-03#endpoints Endpoints

SVC-API is the only backend the frontend calls. It exposes GET /v1/accounts, GET /v1/transactions, GET /v1/insights and GET /v1/cashflow/export.

## SPEC-03#pagination Pagination

List endpoints return at most 50 items per page and use cursor pagination with a `cursor` query parameter and a `next_cursor` field in the response. Adding pagination to an existing list endpoint is backward compatible when the default page returns the first 50 items.

## SPEC-03#versioning Versioning

A breaking change (a removed or renamed field, a changed type) needs a new API version, for example /v2. The old version stays available for 90 days.
