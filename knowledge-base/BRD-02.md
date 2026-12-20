# Business requirements: Open Finance connectivity

Document ID: BRD-02
Type: business requirements
Status: current

## BRD-02#connect-accounts Connecting accounts

Users connect bank and credit card accounts through Open Finance consent. Orbit never asks for or stores bank usernames or passwords.

## BRD-02#data-freshness Data freshness

Connected accounts are refreshed at least once a day so the agent's insights reflect the previous day's transactions.

## BRD-02#consent-expiry Consent expiry

Each consent has an expiry date. The user is reminded before it expires and can renew it from the app. After expiry, Orbit stops fetching data for that account.
