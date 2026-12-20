# Engineering policy: code rules

Document ID: ENG-01
Type: engineering policy
Status: current

## ENG-01#tests Tests

Every change ships with tests. Logic changes need unit tests, and a change to a public API endpoint (SPEC-03) also needs a contract test for that endpoint.

## ENG-01#api-compatibility Backward-compatible API changes

An API change adds only new optional fields or parameters. A breaking change needs a new API version under SPEC-03#versioning.

## ENG-01#input-validation Input validation

Each service validates its input at its boundary (API requests, queue messages, data from Open Finance) and rejects invalid input with a clear error.

## ENG-01#secrets-and-logs Secrets and logs

No secrets, keys or personal financial data in code, config files or logs. Account numbers appear in logs only in masked form, as in ARCH-02#financial-data.

## ENG-01#pull-requests Pull requests

Keep pull requests small, one purpose each. One reviewer from the owning team (owner_team in the service catalog) approves before merge.

## ENG-01#migrations Database migrations

Every migration is reversible, with a tested rollback step. A migration is a schema change and goes through RISK-01#database.
