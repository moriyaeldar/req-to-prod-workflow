/**
 * Operator CLI. Approvals come only from these commands, never from requirement text or model output.
 *   start "<requirement>"           start a workflow, prints its ID
 *   status <id>                     show the pending step and the log
 *   approve <id>                    approve the pending step
 *   edit <id> "<summary>"           replace the pending step's summary, then approve
 *   reject <id> ["<reason>"]        reject; nothing is saved
 *   answer <id> "<text>"            answer a needs_info question
 *   tracker                         list saved tickets
 */
import "dotenv/config";
import { Connection, Client } from "@temporalio/client";
import { createHash } from "node:crypto";
import { decideSignal, answerSignal, stateQuery, requirementToProduction, type State } from "./temporal/workflows.js";
import { listTickets } from "./tracker.js";

const TASK_QUEUE = "req-to-prod";
const [cmd, id, arg] = process.argv.slice(2);
const operator = process.env.OPERATOR ?? process.env.USER ?? "operator";

if (cmd === "tracker") {
  const t = listTickets();
  console.log(`${t.length} ticket(s) in ${process.env.TRACKER_DIR ?? "data/tracker"}`);
  for (const x of t) console.log(`- ${x.draft_id} [${x.kind}] ${x.title} (approved by ${x.approved_by})`);
  process.exit(0);
}

const client = new Client({ connection: await Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "localhost:7233" }) });

function show(s: State) {
  console.log(`phase: ${s.phase}`);
  for (const l of s.log) console.log(`  ${l}`);
  if (s.pending) {
    const o = s.pending.output;
    console.log(`\npending ${s.pending.kind} for ${s.pending.agent} (step ${s.pending.stepId}${s.pending.draftId ? `, draft ${s.pending.draftId}` : ""})`);
    console.log(`  status:   ${o.status}\n  summary:  ${o.summary}\n  next:     ${o.next_action}\n  evidence: ${o.evidence_ids.join(", ") || "none"}${o.risk_flags.length ? `\n  risks:    ${o.risk_flags.join(", ")}` : ""}${o.question ? `\n  question: ${o.question}` : ""}`);
  }
}

async function pending(id: string) {
  const s = await client.workflow.getHandle(id).query(stateQuery);
  if (!s.pending) throw new Error(`Nothing is pending for ${id} (phase ${s.phase}).`);
  return s.pending;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function settle(id: string) {
  // Wait until the workflow pauses again or finishes, then print its state.
  for (let i = 0; i < 120; i++) {
    const s = await client.workflow.getHandle(id).query(stateQuery);
    if (s.phase !== "running") return show(s);
    await sleep(1000);
  }
  console.log("Still running; check again with status.");
}

switch (cmd) {
  case "start": {
    const requirement = id;
    const wid = `req-${createHash("sha256").update(requirement).digest("hex").slice(0, 8)}-${Date.now().toString(36)}`;
    await client.workflow.start(requirementToProduction, { taskQueue: TASK_QUEUE, workflowId: wid, args: [requirement] });
    console.log(`started ${wid}`);
    await settle(wid);
    break;
  }
  case "status":
    show(await client.workflow.getHandle(id).query(stateQuery));
    break;
  case "approve":
  case "reject":
  case "edit": {
    const p = await pending(id);
    if (p.kind === "answer") throw new Error("This step is waiting for an answer: use answer.");
    await client.workflow.getHandle(id).signal(decideSignal, {
      stepId: p.stepId,
      decision: cmd,
      by: operator,
      ...(cmd === "edit" ? { editedSummary: arg } : {}),
      ...(cmd === "reject" && arg ? { note: arg } : {}),
    });
    await settle(id);
    break;
  }
  case "answer": {
    const p = await pending(id);
    await client.workflow.getHandle(id).signal(answerSignal, { stepId: p.stepId, text: arg });
    await settle(id);
    break;
  }
  default:
    console.log("Commands: start, status, approve, edit, reject, answer, tracker");
}
process.exit(0);
