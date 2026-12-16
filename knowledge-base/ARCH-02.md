# Data ownership

Document ID: ARCH-02
Type: architecture
Status: current

## ARCH-02#db-ownership Database ownership

Each service owns its own database. No service reads or writes another service's tables directly; it calls that service's API instead. Any change to a table, column or index is a schema change and follows RISK-01#database.

## ARCH-02#analytics-store Analytics store

The analytics store is a read-only copy of usage events, refreshed every hour. Reports may lag real usage by up to one hour, and that lag is expected.
