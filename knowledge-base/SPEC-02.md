# Functional spec (frontend): account connection flow

Document ID: SPEC-02
Type: functional specification
System: frontend (SVC-WEB)
Status: current

## SPEC-02#flow Flow

The user picks a bank or card issuer, reviews which data Orbit will read and for how long, and is redirected to the institution to approve the Open Finance consent. On return, SVC-WEB shows the connected account and its consent expiry date.

## SPEC-02#errors Error states

If the institution rejects or the user cancels, the screen explains that nothing was connected and offers to try again. No partial account is saved.
