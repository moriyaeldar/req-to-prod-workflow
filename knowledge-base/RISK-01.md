# Engineering policy: risky changes

Document ID: RISK-01
Type: engineering policy
Status: current

## RISK-01#database Database changes

A schema change (new table, renamed or removed column, new index on a large table) is risky. Escalate to the owning team and the database reviewer, with the service ID, the table and a migration plan.

## RISK-01#security Security and personal data

A change to sign-in, permissions, consent handling, or access to personal financial data is risky. Escalate for security review before design.

## RISK-01#payments Payments and money movement

Any change that initiates or schedules a transfer or payment is risky. Escalate to the compliance lead; do not plan it without approval.

## RISK-01#regulated-advice Regulated advice

Any agent behavior that could count as investment, pension or insurance advice is risky. Escalate to the compliance lead.
