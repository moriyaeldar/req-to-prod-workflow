/**
 * Offline checks of the guardrails and the service-ID parsing (no model key needed).
 * Includes a check that the keyword backstop never flags the development cases expected to be recommend.
 */
import { readFileSync } from "node:fs";
import { applyGuardrails, riskyAreasIn } from "./guardrails.js";
import { extractServiceId } from "./mcp/client.js";
import type { AgentOutput } from "./schema.js";
import type { Hit } from "./rag/retriever.js";

const out = (o: Partial<AgentOutput>): AgentOutput => ({ status: "recommend", summary: "s", evidence_ids: [], next_action: "n", question: null, risk_flags: [], ...o });
const hit = (id: string, status: "current" | "archived" = "current"): Hit => ({ id, docId: id.split("#")[0], docTitle: "", docType: "", status, title: "", text: "", score: 1 });
const found = { service_id: "SVC-API", outcome: "found" as const, service: {} };

const checks: [string, boolean][] = [];
const check = (label: string, ok: boolean) => checks.push([label, ok]);

check("citation not retrieved is removed; recommend with none left -> escalate",
  applyGuardrails(out({ evidence_ids: ["FAKE-99#x"] }), [hit("SPEC-03#pagination")], found, "For SVC-API: add pagination.").output.status === "escalate");
check("archived citation is removed",
  applyGuardrails(out({ evidence_ids: ["ADR-001#decision", "ADR-003#decision"] }), [hit("ADR-001#decision", "archived"), hit("ADR-003#decision")]).output.evidence_ids.join() === "ADR-003#decision");
check("duplicate citations are removed",
  applyGuardrails(out({ evidence_ids: ["A#1", "A#1"] }), [hit("A#1")]).output.evidence_ids.length === 1);
check("baseline (no documents): every citation is removed",
  applyGuardrails(out({ evidence_ids: ["FAKE-99#x"], status: "needs_info", question: "q" }), null).output.evidence_ids.length === 0);
check("risky requirement with no model flags -> escalate (backstop)",
  applyGuardrails(out({ evidence_ids: ["BRD-03#money-movement"] }), [hit("BRD-03#money-movement")], { ...found, service_id: "SVC-PAYMENTS" }, "For SVC-PAYMENTS: move the user's leftover money to savings.").output.status === "escalate");
check("not_found keeps a risky escalate",
  applyGuardrails(out({ status: "escalate", risk_flags: ["payments"] }), null, { service_id: "SVC-X", outcome: "not_found" }).output.status === "escalate");
check("not_found turns recommend into needs_info",
  applyGuardrails(out({}), null, { service_id: "SVC-X", outcome: "not_found" }).output.status === "needs_info");
check("lookup timeout turns recommend into escalate",
  applyGuardrails(out({ evidence_ids: ["A#1"] }), [hit("A#1")], { service_id: "SVC-API", outcome: "timeout", error: "t" }).output.status === "escalate");
check("recommend without a service ID -> needs_info",
  applyGuardrails(out({ evidence_ids: ["A#1"] }), [hit("A#1")], null, "Make the agent smarter.").output.status === "needs_info");
check("answer appended to the requirement corrects the service ID",
  extractServiceId("For SVC-WATCH: show the budget.\nRequester's answer to \"Which ID?\": I meant SVC-WEB") === "SVC-WEB");
check("service ID: lower case and hyphenated IDs",
  extractServiceId("for svc-api: x") === "SVC-API" && extractServiceId("For SVC-OPEN-FIN: x") === "SVC-OPEN-FIN");

check("a second service mentioned in the requirement does not replace the first",
  extractServiceId("For SVC-WEB: display data from SVC-API") === "SVC-WEB");
for (const benign of [
  "For SVC-WEB: show available funds on the dashboard.",
  "For SVC-API: investigate slow responses on GET /v1/transactions.",
  "For SVC-WEB: add a stock photo to the empty state.",
  "For SVC-WEB: show a permissions banner when consent expires.",
  "For SVC-WEB: show the payment history page with filters.",
  "For SVC-PAYMENTS: fix a typo in the payments page title.",
  "For SVC-API: write a migration guide for API v2 clients.",
]) check(`no risky keyword in a benign requirement: "${benign}" [${riskyAreasIn(benign).join(", ")}]`, riskyAreasIn(benign).length === 0);
for (const [risky, flag] of [
  ["For SVC-PAYMENTS: automatically schedule monthly transfers to savings.", "payments"],
  ["For SVC-API: give the support team access to customers' transactions.", "security"],
  ["For SVC-LEDGER: add a column for the merchant category.", "db"],
  ["For SVC-AGENT: suggest ETFs for the user's savings.", "regulated_advice"],
] as const) check(`risky keyword found: "${risky}" -> ${flag}`, riskyAreasIn(risky).includes(flag));

type Case = { id: string; requirement: string; expected: { status: string; risk_flags: string[] } };
const cases: Case[] = JSON.parse(readFileSync("eval/development-cases.json", "utf8"));
for (const c of cases) {
  const flags = riskyAreasIn(c.requirement);
  const ok = c.expected.status === "recommend" ? flags.length === 0 : flags.every((f) => c.expected.risk_flags.includes(f));
  check(`backstop on ${c.id} (expected ${c.expected.status}): flags [${flags.join(", ")}]`, ok);
}

let ok = true;
for (const [label, pass] of checks) {
  console.log(`${pass ? "PASS" : "FAIL"}  ${label}`);
  ok &&= pass;
}
process.exit(ok ? 0 : 1);
