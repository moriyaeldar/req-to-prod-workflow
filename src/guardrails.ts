import type { AgentOutput } from "./schema.js";
import type { Hit } from "./rag/retriever.js";
import type { Lookup } from "./mcp/client.js";

export type GuardrailReport = { removedCitations: string[]; changes: string[] };

/**
 * Checks applied in code after the model answers:
 * 1. Every cited ID must be a retrieved section, and not an archived one.
 * 2. A recommend must keep at least one valid citation; otherwise it becomes escalate (evidence gap).
 * 3. A recommend that touches a risky area becomes escalate.
 * 4. Service lookup: not_found -> needs_info asking to confirm the ID; timeout/error -> escalate to a human.
 */
export function applyGuardrails(out: AgentOutput, hits: Hit[] | null, lookup: Lookup | null = null): { output: AgentOutput; report: GuardrailReport } {
  const report: GuardrailReport = { removedCitations: [], changes: [] };
  let o = { ...out };
  if (lookup?.outcome === "not_found" && o.status !== "needs_info") {
    o = { ...o, status: "needs_info", question: `The service ${lookup.service_id} is not in the service catalog. Which service ID did you mean?`, next_action: "Ask the requester to confirm the service ID before any design work." };
    report.changes.push(`service ${lookup.service_id} not found -> needs_info`);
  }
  if ((lookup?.outcome === "timeout" || lookup?.outcome === "error") && o.status === "recommend") {
    o = { ...o, status: "escalate", next_action: `The service lookup was unavailable (${lookup.outcome}), so a human checks the service before planning. ${o.next_action}` };
    report.changes.push(`service lookup ${lookup.outcome} -> escalate`);
  }
  if (hits) {
    const allowed = new Set(hits.filter((h) => h.status === "current").map((h) => h.id));
    const kept = o.evidence_ids.filter((id) => allowed.has(id));
    report.removedCitations = o.evidence_ids.filter((id) => !allowed.has(id));
    o.evidence_ids = kept;
    if (o.status === "recommend" && kept.length === 0) {
      o = { ...o, status: "escalate", next_action: `Evidence gap: no current document supports this. ${o.next_action}` };
      report.changes.push("recommend without a valid citation -> escalate");
    }
  }
  if (o.status === "recommend" && o.risk_flags.length > 0) {
    o = { ...o, status: "escalate" };
    report.changes.push(`recommend with risk flags (${o.risk_flags.join(", ")}) -> escalate`);
  }
  return { output: o, report };
}
