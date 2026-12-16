# Functional spec: notifications API

Document ID: SPEC-02
Type: functional specification
Status: current

## SPEC-02#endpoints Endpoints

SVC-NOTIFY exposes GET /v1/notifications (list a user's notifications) and POST /v1/notifications/read (mark as read).

## SPEC-02#pagination Pagination

List endpoints return at most 50 items per page and use cursor pagination with a `cursor` query parameter and a `next_cursor` field in the response. Adding pagination to an existing list endpoint is backward compatible when the default page returns the first 50 items.

## SPEC-02#versioning Versioning

A breaking change (a removed or renamed field, a changed type) needs a new API version, for example /v2. The old version stays available for 90 days.
