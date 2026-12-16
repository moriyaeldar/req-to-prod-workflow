# Deploy procedure

Document ID: DEP-01
Type: engineering policy
Status: current

## DEP-01#pipeline Pipeline

Every change deploys to staging first, runs the smoke tests, and needs one human approval before production.

## DEP-01#feature-flags Feature flags

A user-facing change ships behind a feature flag that is off by default. The owning team turns it on after the production deploy.

## DEP-01#rollback Rollback

If smoke tests fail in production, roll back to the previous release and open a follow-up ticket.

## DEP-01#release-days Release days

Production releases run Sunday to Thursday. No production release runs on Friday or Saturday, except a rollback or an approved hotfix.
