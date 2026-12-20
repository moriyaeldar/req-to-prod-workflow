import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { AgentOutput } from "./schema.js";
import { printDraft, type Draft } from "./drafts.js";

/**
 * Saves each agent's draft as a Markdown file, so the operator can open it in an editor:
 *   output/<workflowId>/requirement.md
 *   output/<workflowId>/<NN>-<agent>.md   (NN = step number, e.g. 03-build.md)
 * The file is written when the step pauses for a human, and written again with the outcome.
 * Writing the same step twice replaces the file, so a Temporal retry is harmless (idempotent).
 * These files are for reading only: approvals come from the CLI or the web UI, never from these files.
 */
export const outputDir = () => process.env.OUTPUT_DIR ?? "output";
export const runOutputDir = (workflowId: string) => resolve(outputDir(), safe(workflowId));

const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, "_");

export type StepRecord = {
  workflowId: string;
  requirement: string;
  stepId: string; // e.g. "build-3"
  agent: string;
  kind: "approval" | "answer" | "escalation";
  output: AgentOutput;
  draft?: Draft;
  guardrails: string[];
  fallback: boolean;
  /** "waiting for a decision", "approved by X", "rejected by X (reason)", ... */
  outcome: string;
};

export function stepFileName(stepId: string, agent: string) {
  const n = Number(stepId.split("-").at(-1));
  return `${Number.isFinite(n) ? String(n).padStart(2, "0") : safe(stepId)}-${safe(agent)}.md`;
}

export function renderStep(r: StepRecord): string {
  const o = r.output;
  const lines = [
    `# ${r.agent} (step ${r.stepId})`,
    "",
    `- **Outcome:** ${r.outcome}`,
    `- **Kind:** ${r.kind}`,
    `- **Status:** ${o.status}${r.fallback ? " (model fallback: no automatic result)" : ""}`,
    `- **Evidence:** ${o.evidence_ids.join(", ") || "none"}`,
    ...(o.risk_flags.length ? [`- **Risks:** ${o.risk_flags.join(", ")}`] : []),
    ...(r.guardrails.length ? [`- **Guardrails:** ${r.guardrails.join("; ")}`] : []),
    "",
    "## Summary",
    "",
    o.summary,
    "",
    "## Next action",
    "",
    o.next_action,
    ...(o.question ? ["", "## Question for the requester", "", o.question] : []),
    ...(r.draft ? ["", "## Tracker record (saved only if approved)", "", "```", printDraft(r.draft), "```"] : []),
    "",
  ];
  return lines.join("\n");
}

const writeAtomic = (file: string, text: string) => {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
};

/** Activity: writes the step file (and the requirement file). Returns the file path. */
export async function saveStepFile(r: StepRecord): Promise<{ file: string }> {
  const dir = runOutputDir(r.workflowId);
  mkdirSync(dir, { recursive: true });
  writeAtomic(join(dir, "requirement.md"), `# Requirement\n\nWorkflow: ${r.workflowId}\n\n${r.requirement}\n`);
  const file = join(dir, stepFileName(r.stepId, r.agent));
  writeAtomic(file, renderStep(r));
  return { file };
}
