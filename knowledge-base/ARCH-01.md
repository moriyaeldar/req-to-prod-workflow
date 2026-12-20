# Architecture: system overview

Document ID: ARCH-01
Type: architecture
Status: current

## ARCH-01#systems Systems and services

Frontend: SVC-WEB (React web app). Backend: SVC-API (the API the frontend calls), SVC-AGENT (agent engine and insights), SVC-OPENFIN (Open Finance connector: consents and data fetch), SVC-LEDGER (transaction store and categorization), SVC-NOTIFY (email and in-app notifications). SVC-PAYMENTS is reserved for future payment initiation and is not live.

## ARCH-01#integration Integration boundary

Only SVC-OPENFIN talks to banks and card issuers, through their Open Finance APIs. Other services read account and transaction data from SVC-LEDGER.
