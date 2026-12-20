# Reference example: Open Banking at RiseUp (Israel)

Document ID: REF-01
Type: reference example (external company, public sources)
Status: current

## REF-01#purpose Purpose of this example

This document describes how a real Israeli company, RiseUp, uses Open Banking, based only on public sources listed at the end. It is a reference example for comparison. It is not Orbit's own requirement or policy: when it differs from an Orbit document (BRD, SPEC, ARCH, ADR, RISK), the Orbit document wins.

## REF-01#company RiseUp in short

RiseUp was founded in 2017 and builds AI-driven financial insights for households: it connects to the user's bank and credit card accounts and helps them manage their monthly cashflow. On 28 September 2022 RiseUp was among the first four companies to receive a license from the Israel Securities Authority as a financial information service provider, under the Financial Information Service Law, 2021.

## REF-01#israel-regulation Open Banking regulation in Israel

Open Banking in Israel rests on Bank of Israel Directive 368 (implementation of the Open Banking standard) and on the Financial Information Service Law, 2021, which took effect in June 2022. Licensed providers must meet requirements for risk management, information security and consumer protection. Shared data covers account balances and transactions, credit cards, loans, deposits and savings. Payment initiation came in a later phase (from January 2023). Providers that used screen scraping before the law could keep it only during a transition period that ended on 14 December 2024.

## REF-01#consent-flow Consent flow in a licensed provider

The provider gets a customer's financial data only after the customer consents. The customer chooses the types of data, the banks and accounts, and how long access lasts, and gives the initial consent with the bank itself. The data then arrives through a secure online API, not through the customer's bank password. In Orbit, the same pattern is owned by SVC-OPENFIN (ADR-003#decision); a change to consent handling is a security change under RISK-01#security.

## REF-01#from-scraping-to-api From screen scraping to API

The Israeli transition from screen scraping to licensed API access mirrors Orbit's own history: ADR-001 (archived) fetched data with stored credentials, and ADR-003 replaced it with Open Finance APIs and consent tokens. New work follows ADR-003, never scraping.

## REF-01#payments-later Payments as a later step

RiseUp began with read-only insights and later added payment features abroad through Open Banking partners (Yapily, Salt Edge) that provide payment initiation, so customers can act on an insight, for example by moving money to savings. In Orbit, version 1 is read-only (BRD-03#money-movement); any requirement that moves money is risky under RISK-01#payments and needs the compliance lead's approval.

## Sources

- Funder, ISA grants the first four financial information service licenses (RiseUp among them): https://www.funder.co.il/article/139706
- Legalink, "Open Banking is taking off in Israel" (Feb 2023): https://www.legalink.net/en/publications/newsletters/open-banking-is-taking-off-in-israel/3157/
- Bank of Israel, Open Banking: https://www.boi.org.il/roles/supervisionregulation/bank-sup/open-banking/
- Yapily, "RiseUp partners with Yapily": https://www.yapily.com/blog/riseup-partners-with-yapily/
- The Fintech Times, "RiseUp and Salt Edge join forces": https://thefintechtimes.com/riseup-and-salt-edge-join-forces-to-bridge-financial-insights-and-payments-with-open-banking/
