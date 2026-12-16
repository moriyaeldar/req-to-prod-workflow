/**
 * The four approval checks, each with its own empty tracker directory.
 * Uses a real escalation draft for R3 (automatic money movement).
 * The decisions here stand in for the operator; in the app they come only from the operator's CLI command.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { runAnalysis } from "./agents/analysis.js";
import { applyGuardrails } from "./guardrails.js";
import { retrieve, formatContext } from "./rag/retriever.js";
import { lookupService, extractServiceId, closeMcp } from "./mcp/client.js";
import { followUpDraft, printDraft } from "./drafts.js";
import { saveTicket, listTickets } from "./tracker.js";

const r3 = JSON.parse(readFileSync("eval/development-cases.json", "utf8")).find((c: { id: string }) => c.id === "R3");
const hits = await retrieve(r3.requirement);
const lookup = await lookupService(extractServiceId(r3.requirement)!);
const { output } = applyGuardrails((await runAnalysis(r3.requirement, formatContext(hits), lookup)).output, hits, lookup);
await closeMcp();
if (output.status !== "escalate") throw new Error(`Expected escalate for R3, got ${output.status}`);
const draft = followUpDraft("approval-checks-R3", "analysis", r3.requirement, output, lookup.service_id);
console.log(printDraft(draft) + "\n");

const fresh = (name: string) => (process.env.TRACKER_DIR = mkdtempSync(join(tmpdir(), `tracker-${name}-`)));
const approve = () => saveTicket({ ...draft, approved_by: "operator" });
const results: [string, number, number][] = [];

fresh("pending");
results.push(["Draft generated, left pending", listTickets().length, 0]);

fresh("approve");
approve();
results.push(["Pending draft approved", listTickets().length, 1]);

fresh("reject");
// Rejection saves nothing.
results.push(["Draft rejected (empty store)", listTickets().length, 0]);

fresh("double");
approve();
const second = approve();
results.push([`Same draft approved twice (second save created=${second.created})`, listTickets().length, 1]);

let ok = true;
for (const [label, got, want] of results) {
  console.log(`${got === want ? "PASS" : "FAIL"}  ${label}: ${got} ticket(s), expected ${want}`);
  ok &&= got === want;
}
process.exit(ok ? 0 : 1);
