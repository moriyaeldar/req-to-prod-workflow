# API design

Document ID: CODE-02
Status: current

## CODE-02#pagination Pagination

List endpoints return at most 50 items per page and use cursor pagination with a `cursor` query parameter and a `next_cursor` field in the response. Adding pagination to an existing list endpoint is backward compatible when the default page returns the first 50 items.

## CODE-02#versioning Versioning

A breaking change to a public endpoint (a removed or renamed field, a changed type) needs a new API version, for example /v2. The old version stays available for 90 days.
