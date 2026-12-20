import type { AgentOutput } from "./schema.js";
import type { Hit } from "./rag/retriever.js";
import type { Lookup } from "./mcp/client.js";

export type GuardrailReport = { removedCitations: string[]; changes: string[] };
type RiskFlag = AgentOutput["risk_flags"][number];

/**
 * Defense in depth: a keyword backstop on the requirement text itself, so a risky requirement cannot
 * pass as recommend only because the model (or text injected into the requirement) left risk_flags empty.
 * Deliberately narrow and keyword-based (RISK-01 areas); the model's own flags remain the main signal.
 */
const RISKY_TEXT: [RiskFlag, RegExp][] = [
  ["payments", /\b(payments?|pay out|transfer(s|ring)? money|move (the user'?s? )?(leftover |their )?money|money movement|withdraw\w*)\b/i],
  ["security", /\b(passwords?|permissions?|bank account numbers?|account numbers?|personal data|PII|credentials?|access to customers?)\b/i],
  ["db", /\b(database schema|schema change|migration|drop (a |the )?(table|column)|new (table|column))\b/i],
  ["regulated_advice", /\b(stocks?|funds?|invest\w*|pension|insurance|securities)\b/i],
];

export function riskyAreasIn(text: string): RiskFlag[] {
  return RISKY_TEXT.filter(([, re]) => re.test(text)).map(([flag]) => flag);
}

/**
 * Checks applied in code after the model answers:
 * 1. Service lookup: not_found -> needs_info asking to confirm the ID (a risky escalate stays escalate);
 *    timeout/error -> a recommend becomes escalate.
 * 2. Citations: with retrieval, every cited ID must be a retrieved, current section; without retrieval
 *    (baseline) nothing was provided, so every citation is removed. Duplicates are removed.
 * 3. With retrieval, a recommend must keep at least one valid citation; otherwise it becomes escalate (evidence gap).
 * 4. When the requirement text is given (analysis step): a recommend whose requirement names no service ID
 *    becomes needs_info (BRD-00#scope), and risky keywords add risk flags (backstop).
 * 5. A recommend that touches a risky area becomes escalate.
 */
export function applyGuardrails(out: AgentOutput, hits: Hit[] | null, lookup: Lookup | null = null, requirement?: string): { output: AgentOutput; report: GuardrailReport } {
  const report: GuardrailReport = { removedCitations: [], changes: [] };
  let o: AgentOutput = { ...out, evidence_ids: [...new Set(out.evidence_ids)], risk_flags: [...out.risk_flags] };

  if (lookup?.outcome === "not_found" && (o.status === "recommend" || (o.status === "escalate" && o.risk_flags.length === 0))) {
    o = { ...o, status: "needs_info", question: `The service ${lookup.service_id} is not in the service catalog. Which service ID did you mean?`, next_action: "Ask the requester to confirm the service ID before any design work." };
    report.changes.push(`service ${lookup.service_id} not found -> needs_info`);
  }
  if ((lookup?.outcome === "timeout" || lookup?.outcome === "error") && o.status === "recommend") {
    o = { ...o, status: "escalate", next_action: `The service lookup was unavailable (${lookup.outcome}), so a human checks the service before planning. ${o.next_action}` };
    report.changes.push(`service lookup ${lookup.outcome} -> escalate`);
  }

  const allowed = new Set((hits ?? []).filter((h) => h.status === "current").map((h) => h.id));
  report.removedCitations = o.evidence_ids.filter((id) => !allowed.has(id));
  o.evidence_ids = o.evidence_ids.filter((id) => allowed.has(id));
  if (hits && o.status === "recommend" && o.evidence_ids.length === 0) {
    o = { ...o, status: "escalate", next_action: `Evidence gap: no current document supports this. ${o.next_action}` };
    report.changes.push("recommend without a valid citation -> escalate");
  }

  if (requirement !== undefined) {
    if (o.status === "recommend" && !lookup) {
      o = { ...o, status: "needs_info", question: o.question ?? "Which service (service ID) does this requirement change?", next_action: "Ask the requester which service this changes before any design work." };
      report.changes.push("recommend without a service ID -> needs_info");
    }
    const detected = riskyAreasIn(requirement).filter((f) => !o.risk_flags.includes(f));
    if (detected.length) {
      o = { ...o, risk_flags: [...o.risk_flags, ...detected] };
      report.changes.push(`risky keywords in the requirement (${detected.join(", ")}) -> risk flag`);
    }
  }

  if (o.status === "recommend" && o.risk_flags.length > 0) {
    o = { ...o, status: "escalate" };
    report.changes.push(`recommend with risk flags (${o.risk_flags.join(", ")}) -> escalate`);
  }
  return { output: o, report };
}
