import { ApplicationFailure } from "@temporalio/activity";
import { runAnalysis } from "../agents/analysis.js";
import { runChainAgent, type AgentName } from "../agents/chain.js";
import { applyGuardrails } from "../guardrails.js";
import { retrieve, formatContext } from "../rag/retriever.js";
import { lookupService, extractServiceId } from "../mcp/client.js";
import type { AgentOutput } from "../schema.js";

export { saveTicket } from "./save-ticket.js";
export { saveStepFile } from "../step-files.js";

export type StepResult = { output: AgentOutput; serviceId: string | null; lookupOutcome: string | null; guardrails: string[]; valid: boolean };

// Errors a retry cannot fix (bad or missing key, no permission): fail at once instead of retrying.
const PERMANENT = /API key|API_KEY_INVALID|PERMISSION_DENIED|\b(400|401|403)\b/i;

/** Runs one agent: retrieval, service lookup (analysis only), model call, then the guardrails in code. */
export async function runAgent(agent: AgentName, requirement: string, history: { agent: string; output: AgentOutput }[]): Promise<StepResult> {
  try {
    const query = agent === "analysis" ? requirement : `${requirement}\n${history.at(-1)?.output.summary ?? ""}`;
    const hits = await retrieve(query, 5);
    const report = (g: ReturnType<typeof applyGuardrails>) => [...g.report.changes, ...g.report.removedCitations.map((c) => `removed citation ${c}`)];
    if (agent === "analysis") {
      // The requirement may carry the requester's answers; the last service ID named wins (a correction).
      const id = extractServiceId(requirement);
      const lookup = id ? await lookupService(id) : null;
      const r = await runAnalysis(requirement, formatContext(hits), lookup);
      const g = applyGuardrails(r.output, hits, lookup, requirement);
      return { output: g.output, serviceId: id, lookupOutcome: lookup?.outcome ?? null, guardrails: report(g), valid: r.valid };
    }
    const r = await runChainAgent(agent, requirement, history, formatContext(hits));
    const g = applyGuardrails(r.output, hits);
    return { output: g.output, serviceId: null, lookupOutcome: null, guardrails: report(g), valid: r.valid };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (PERMANENT.test(msg)) throw ApplicationFailure.nonRetryable(msg, "PermanentApiError");
    throw e;
  }
}
