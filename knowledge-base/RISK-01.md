# Risky change policy

Document ID: RISK-01
Type: engineering policy
Status: current

## RISK-01#database Database changes

Any schema change (new table, renamed or removed column, new index on a large table) is a risky change. Escalate it to the owning team and the database reviewer before design. Include the service ID, the table and the migration plan.

## RISK-01#security Security changes

A change to sign-in, permissions, or access to personal data (email addresses, passwords, payment details) is a risky change. Escalate it for security review before design.

## RISK-01#payments Payments changes

A change to checkout, payment methods or stored payment details is a risky change. Escalate it to the billing team and do not plan it without their approval.
