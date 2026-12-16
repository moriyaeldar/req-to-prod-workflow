# System overview

Document ID: ARCH-01
Type: architecture
Status: current

## ARCH-01#services Services

The platform has five services: SVC-AUTH (sign-in, users, permissions), SVC-BILLING (invoices and payments), SVC-REPORTS (usage reports and exports), SVC-DASHBOARD (the customer dashboard UI) and SVC-NOTIFY (email and in-app notifications). Each service has one owning team, listed in the service catalog.

## ARCH-01#reports-service Reports service

SVC-REPORTS generates monthly usage reports from the analytics store, which it reads but does not write. It already has an export module that supports CSV and PDF output. A new download format or a new download button on the reports page reuses this module and needs no schema change.
