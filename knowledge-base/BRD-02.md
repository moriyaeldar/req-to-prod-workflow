# Business requirements: payments

Document ID: BRD-02
Type: business requirements
Status: current

## BRD-02#payment-methods Payment methods

Checkout supports credit cards only. Any new payment method is a business decision of the billing team and a risky change under RISK-01#payments.

## BRD-02#stored-details Stored payment details

Only the payment provider's token is stored. No raw account identifiers of a payment provider are stored on the customer record without billing and security approval.
