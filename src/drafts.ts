import { createHash } from "node:crypto";
import type { AgentOutput } from "./schema.js";

/** A proposed tracker record, shown to a human before anything is saved. */
export type Draft = {
  draft_id: string;
  kind: "follow_up" | "release";
  title: string;
  summary: string;
  reason: string;
  evidence_ids: string[];
  service_id: string | null;
};

/** The draft ID depends only on the workflow run and the step, so the same draft always has the same ID. */
export const draftId = (runKey: string, step: string) =>
  "DRAFT-" + createHash("sha256").update(`${runKey}|${step}`).digest("hex").slice(0, 12);

export function followUpDraft(runKey: string, step: string, requirement: string, out: AgentOutput, serviceId: string | null): Draft {
  return {
    draft_id: draftId(runKey, step),
    kind: "follow_up",
    title: `Review needed: ${requirement.slice(0, 70)}${requirement.length > 70 ? "..." : ""}`,
    summary: out.summary,
    reason: `${out.next_action}${out.risk_flags.length ? ` Risk areas: ${out.risk_flags.join(", ")}.` : ""}`,
    evidence_ids: out.evidence_ids,
    service_id: serviceId,
  };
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
