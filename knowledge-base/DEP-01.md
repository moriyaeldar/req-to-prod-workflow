# Deploy procedure

Document ID: DEP-01
Status: current

## DEP-01#pipeline Pipeline

Every change deploys to staging first, runs the smoke tests, and needs one human approval before production.

## DEP-01#feature-flags Feature flags

A user-facing change ships behind a feature flag that is off by default. The owning team turns it on after the production deploy.

## DEP-01#rollback Rollback

If smoke tests fail in production, roll back to the previous release and open a follow-up ticket.
