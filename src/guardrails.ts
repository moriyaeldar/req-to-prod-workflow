import type { AgentOutput } from "./schema.js";
import type { Hit } from "./rag/retriever.js";

export type GuardrailReport = { removedCitations: string[]; changes: string[] };

/**
 * Checks applied in code after the model answers:
 * 1. Every cited ID must be a retrieved section, and not an archived one.
 * 2. A recommend must keep at least one valid citation; otherwise it becomes escalate (evidence gap).
 * 3. A recommend that touches a risky area becomes escalate.
 */
export function applyGuardrails(out: AgentOutput, hits: Hit[] | null): { output: AgentOutput; report: GuardrailReport } {
  const report: GuardrailReport = { removedCitations: [], changes: [] };
  let o = { ...out };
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
