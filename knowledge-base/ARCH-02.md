# Architecture: data ownership and personal data

Document ID: ARCH-02
Type: architecture
Status: current

## ARCH-02#db-ownership Database ownership

Each service owns its own database. No service reads another service's tables directly; it calls that service's API. Any change to a table, column or index is a schema change under RISK-01#database.

## ARCH-02#financial-data Financial data

Account numbers and transactions are personal financial data. They are encrypted at rest, shown to the user only in masked form (last 4 digits of an account number), and never exposed to internal staff tools. Any change to who can see this data is a security change under RISK-01#security.
