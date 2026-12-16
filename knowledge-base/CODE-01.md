# Coding standards

Document ID: CODE-01
Status: current

## CODE-01#typescript TypeScript

All services are written in TypeScript with strict mode on. Inputs from outside the service are validated with a schema before use.

## CODE-01#tests Tests

Every change ships with unit tests for new logic. A change to a service whose last test run failed cannot be merged until the failing tests are fixed or the failure is explained in the review.
