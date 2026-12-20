/**
 * The approval checks, each with its own empty tracker directory. They share the draft code with the
 * Temporal workflow (followUpDraft gives the same draft ID, decide applies an edit) and call the real
 * saveTicket activity. The workflow's own reject and pending paths are covered by npm run workflow-sim.
 * By default the R3 escalation comes from a fixture, so this runs without a model key;
 * --live asks the model for R3 first.
 * The decisions here stand in for the operator; in the app they come only from the operator (CLI or web UI).
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentOutput } from "./schema.js";
import { followUpDraft, decide, printDraft, type Draft } from "./drafts.js";
import { saveTicket } from "./temporal/save-ticket.js";
import { listTickets } from "./tracker.js";

const RUN_KEY = "approval-checks-R3";
const r3 = JSON.parse(readFileSync("eval/development-cases.json", "utf8")).find((c: { id: string }) => c.id === "R3");

async function r3Output(): Promise<{ output: AgentOutput; serviceId: string | null }> {
  if (!process.argv.includes("--live")) {
    const f = JSON.parse(readFileSync("eval/fixtures/r3-analysis-output.json", "utf8"));
    return { output: AgentOutput.parse(f.output), serviceId: f.service_id };
  }
  const { runAnalysis } = await import("./agents/analysis.js");
  const { applyGuardrails } = await import("./guardrails.js");
  const { retrieve, formatContext } = await import("./rag/retriever.js");
  const { lookupService, extractServiceId, closeMcp } = await import("./mcp/client.js");
  const hits = await retrieve(r3.requirement);
  const lookup = await lookupService(extractServiceId(r3.requirement)!);
  const { output } = applyGuardrails((await runAnalysis(r3.requirement, formatContext(hits), lookup)).output, hits, lookup, r3.requirement);
  await closeMcp();
  return { output, serviceId: lookup.service_id };
}

const { output, serviceId } = await r3Output();
if (output.status !== "escalate") throw new Error(`Expected escalate for R3, got ${output.status}`);
const draft: Draft = followUpDraft(RUN_KEY, "analysis-1", "analysis", r3.requirement, output, serviceId);
console.log(printDraft(draft) + "\n");

const fresh = (name: string) => (process.env.TRACKER_DIR = mkdtempSync(join(tmpdir(), `tracker-${name}-`)));
/** What the workflow does with an operator decision: save only what decide() returns. */
async function operator(decision: "approve" | "edit" | "reject") {
  const record = decide(draft, decision, { summary: "Edited by the operator." });
  return record ? saveTicket({ ...record, approved_by: "operator" }) : null;
}

const results: [string, number, number][] = [];

fresh("pending");
results.push(["Draft generated, left pending (no decision)", listTickets().length, 0]);

fresh("approve");
await operator("approve");
results.push(["Pending draft approved", listTickets().length, 1]);

fresh("reject");
const rejected = await operator("reject");
results.push([`Draft rejected (saveTicket called: ${rejected !== null})`, listTickets().length, 0]);

fresh("double");
await operator("approve");
const second = await operator("approve");
results.push([`Same draft approved twice (second save created=${second?.created})`, listTickets().length, 1]);

fresh("fail-after-write");
process.env.SIMULATE_FAIL_AFTER_WRITE = "1";
let failedOnce = false;
for (let attempt = 1; attempt <= 3; attempt++) {
  try {
    await operator("approve"); // the activity retry, as Temporal would run it
    break;
  } catch {
    failedOnce = true;
  }
}
delete process.env.SIMULATE_FAIL_AFTER_WRITE;
results.push([`Failure right after the write, then retry (first attempt failed: ${failedOnce})`, listTickets().length, 1]);

let ok = true;
for (const [label, got, want] of results) {
  console.log(`${got === want ? "PASS" : "FAIL"}  ${label}: ${got} ticket(s), expected ${want}`);
  ok &&= got === want;
}
process.exit(ok ? 0 : 1);
