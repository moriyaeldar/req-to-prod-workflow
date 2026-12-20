import type { AgentOutput } from "./schema.js";

/**
 * A proposed tracker record, shown to a human before anything is saved.
 * This module is pure (no Node imports) so the Temporal workflow, the CLI and the checks all share it.
 */
export type Draft = {
  draft_id: string;
  kind: "follow_up" | "release";
  title: string;
  summary: string;
  reason: string;
  evidence_ids: string[];
  service_id: string | null;
};

/** Stable draft ID: depends only on the run and the step, so a retry or a repeated approval reuses it. */
export function draftId(runKey: string, step: string): string {
  let h = 0;
  for (const ch of `${runKey}|${step}`) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `DRAFT-${runKey}-${step}-${h.toString(16)}`;
}

const short = (s: string, n = 70) => (s.length > n ? `${s.slice(0, n)}...` : s);

export function followUpDraft(runKey: string, step: string, agent: string, requirement: string, out: AgentOutput, serviceId: string | null): Draft {
  return {
    draft_id: draftId(runKey, step),
    kind: "follow_up",
    title: `Review needed (${agent}): ${short(requirement)}`,
    summary: out.summary,
    reason: `${out.next_action}${out.risk_flags.length ? ` Risk areas: ${out.risk_flags.join(", ")}.` : ""}`,
    evidence_ids: out.evidence_ids,
    service_id: serviceId,
  };
}

export function releaseDraft(runKey: string, requirement: string, last: AgentOutput, evidence: string[], serviceId: string | null): Draft {
  return {
    draft_id: draftId(runKey, "release"),
    kind: "release",
    title: `Release (simulated): ${short(requirement)}`,
    summary: last.summary,
    reason: last.next_action,
    evidence_ids: evidence,
    service_id: serviceId,
  };
}

/** Applies an operator's decision to a draft. Only approve or edit produce a record to save; reject produces nothing. */
export function decide(d: Draft, decision: "approve" | "edit" | "reject", edits: { summary?: string; reason?: string } = {}): Draft | null {
  if (decision === "reject") return null;
  return decision === "edit" ? { ...d, summary: edits.summary ?? d.summary, reason: edits.reason ?? d.reason } : d;
}

export function printDraft(d: Draft): string {
  return [
    `Draft ${d.draft_id} (${d.kind})`,
    `  title:    ${d.title}`,
    `  summary:  ${d.summary}`,
    `  reason:   ${d.reason}`,
    `  evidence: ${d.evidence_ids.join(", ") || "none"}`,
    `  service:  ${d.service_id ?? "unknown"}`,
  ].join("\n");
}
