import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runAnalysis } from "../agents/analysis.js";
import { runChainAgent, type AgentName } from "../agents/chain.js";
import { applyGuardrails } from "../guardrails.js";
import { retrieve, formatContext } from "../rag/retriever.js";
import { lookupService, extractServiceId } from "../mcp/client.js";
import { saveTicket as save, type Ticket } from "../tracker.js";
import type { AgentOutput } from "../schema.js";

export type StepResult = { output: AgentOutput; serviceId: string | null; lookupOutcome: string | null; guardrails: string[]; valid: boolean };

/** Runs one agent: retrieval, service lookup (analysis only), model call, then the guardrails in code. */
export async function runAgent(agent: AgentName, requirement: string, history: { agent: string; output: AgentOutput }[]): Promise<StepResult> {
  const query = agent === "analysis" ? requirement : `${requirement}\n${history.at(-1)?.output.summary ?? ""}`;
  const hits = await retrieve(query, 5);
  if (agent === "analysis") {
    const id = extractServiceId(requirement);
    const lookup = id ? await lookupService(id) : null;
    const r = await runAnalysis(requirement, formatContext(hits), lookup);
    const g = applyGuardrails(r.output, hits, lookup);
    return { output: g.output, serviceId: id, lookupOutcome: lookup?.outcome ?? null, guardrails: [...g.report.changes, ...g.report.removedCitations.map((c) => `removed citation ${c}`)], valid: r.valid };
  }
  const r = await runChainAgent(agent, requirement, history, formatContext(hits));
  const g = applyGuardrails(r.output, hits);
  return { output: g.output, serviceId: null, lookupOutcome: null, guardrails: [...g.report.changes, ...g.report.removedCitations.map((c) => `removed citation ${c}`)], valid: r.valid };
}

/**
 * The only write in the system. Idempotent by draft_id.
 * SIMULATE_FAIL_AFTER_WRITE=1 makes the first attempt for a draft throw right after the write,
 * so Temporal retries it; the retry finds the ticket and creates no duplicate.
 */
export async function saveTicket(t: Omit<Ticket, "saved_at">): Promise<{ created: boolean; total: number }> {
  const { created } = save(t);
  const marker = join(process.env.TRACKER_DIR ?? "data/tracker", `.failed-once-${t.draft_id}`);
  if (process.env.SIMULATE_FAIL_AFTER_WRITE === "1" && !existsSync(marker)) {
    mkdirSync(process.env.TRACKER_DIR ?? "data/tracker", { recursive: true });
    writeFileSync(marker, "");
    throw new Error("Simulated failure after the write");
  }
  const { listTickets } = await import("../tracker.js");
  return { created, total: listTickets().length };
}
