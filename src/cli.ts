/**
 * Operator CLI. Approvals come only from these commands, never from requirement text or model output.
 *   start "<requirement>"           start a workflow, prints its ID
 *   status <id>                     show the pending step and the log
 *   approve <id>                    approve the pending step
 *   edit <id> "<summary>"           replace the pending step's summary, then approve
 *   reject <id> ["<reason>"]        reject (also while a question is open); nothing is saved
 *   override <id> "<reason>"        continue past an escalation, on the operator's responsibility
 *   answer <id> "<text>"            answer a needs_info question
 *   tracker                         list saved tickets
 */
import "dotenv/config";
import { Connection, Client } from "@temporalio/client";
import { createHash } from "node:crypto";
import { decideSignal, answerSignal, stateQuery, requirementToProduction, type State } from "./temporal/workflows.js";
import { TASK_QUEUE } from "./temporal/shared.js";
import { listTickets, trackerDir } from "./tracker.js";
import { printDraft } from "./drafts.js";

const USAGE = `Commands:
  start "<requirement>" | status <id> | approve <id> | edit <id> "<summary>" | reject <id> ["<reason>"]
  override <id> "<reason>" | answer <id> "<text>" | tracker`;

class UsageError extends Error {}
const need = (v: string | undefined, what: string) => {
  if (!v?.trim()) throw new UsageError(`Missing ${what}.\n${USAGE}`);
  return v;
};

function show(s: State) {
  console.log(`phase: ${s.phase}`);
  for (const l of s.log) console.log(`  ${l}`);
  const p = s.pending;
  if (!p) return;
  const o = p.output;
  console.log(`\npending ${p.kind} for ${p.agent} (step ${p.stepId})${p.fallback ? "  [model fallback: no automatic result]" : ""}`);
  console.log(`  status:   ${o.status}\n  summary:  ${o.summary}\n  next:     ${o.next_action}\n  evidence: ${o.evidence_ids.join(", ") || "none"}${o.risk_flags.length ? `\n  risks:    ${o.risk_flags.join(", ")}` : ""}${o.question ? `\n  question: ${o.question}` : ""}`);
  if (p.guardrails.length) console.log(`  guardrails: ${p.guardrails.join("; ")}`);
  if (s.serviceId) console.log(`  service:  ${s.serviceId}`);
  if (p.draft) console.log(`\nIf approved, this record is saved to the tracker:\n${printDraft(p.draft)}`);
  console.log(`\nNext: ${p.kind === "answer" ? "answer <id> \"<text>\" (or reject <id>)" : p.kind === "escalation" ? "approve | edit | reject | override" : "approve | edit | reject"}`);
}

async function main() {
  const [cmd, id, arg] = process.argv.slice(2);
  const operator = process.env.OPERATOR ?? process.env.USER ?? process.env.USERNAME ?? "operator";

  if (cmd === "tracker") {
    const t = listTickets();
    console.log(`${t.length} ticket(s) in ${trackerDir()}`);
    for (const x of t) console.log(`- ${x.draft_id} [${x.kind}] ${x.title} (approved by ${x.approved_by})`);
    return;
  }
  if (!["start", "status", "approve", "edit", "reject", "override", "answer"].includes(cmd ?? "")) {
    console.log(USAGE);
    return;
  }

  need(id, cmd === "start" ? "requirement text" : "workflow ID");
  if (cmd === "edit") need(arg, "new summary");
  if (cmd === "override") need(arg, "reason for the override");
  if (cmd === "answer") need(arg, "answer text");

  const client = new Client({ connection: await Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "localhost:7233" }) });
  const handle = (wid: string) => client.workflow.getHandle(wid);
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  /** Waits until the workflow pauses on a new step or finishes, then prints its state. */
  async function settle(wid: string, previousStep: string | null) {
    for (let i = 0; i < 180; i++) {
      const s = await handle(wid).query(stateQuery);
      if (s.phase !== "running" && (s.pending?.stepId ?? null) !== previousStep) return show(s);
      if (s.phase !== "running" && s.phase !== "waiting") return show(s);
      await sleep(1000);
    }
    console.log("Still running; check again with status.");
  }

  async function pending(wid: string) {
    const s = await handle(wid).query(stateQuery);
    if (!s.pending) throw new UsageError(`Nothing is pending for ${wid} (phase ${s.phase}).`);
    return s.pending;
  }

  switch (cmd) {
    case "start": {
      const requirement = need(id, "requirement text");
      const wid = `req-${createHash("sha256").update(requirement).digest("hex").slice(0, 8)}-${Date.now().toString(36)}`;
      await client.workflow.start(requirementToProduction, { taskQueue: TASK_QUEUE, workflowId: wid, args: [requirement] });
      console.log(`started ${wid}`);
      await settle(wid, null);
      break;
    }
    case "status":
      show(await handle(need(id, "workflow ID")).query(stateQuery));
      break;
    case "approve":
    case "reject":
    case "override":
    case "edit": {
      const wid = need(id, "workflow ID");
      const p = await pending(wid);
      if (cmd === "edit") need(arg, "new summary");
      if (cmd === "override") need(arg, "reason for the override");
      if (p.kind === "answer" && cmd !== "reject") throw new UsageError("This step is waiting for an answer: use answer (or reject).");
      if (cmd === "override" && p.kind !== "escalation") throw new UsageError("override is only for an escalation; use approve.");
      await handle(wid).signal(decideSignal, {
        stepId: p.stepId,
        decision: cmd,
        by: operator,
        ...(cmd === "edit" ? { editedSummary: arg } : {}),
        ...((cmd === "reject" || cmd === "override") && arg ? { note: arg } : {}),
      });
      await settle(wid, p.stepId);
      break;
    }
    case "answer": {
      const wid = need(id, "workflow ID");
      const text = need(arg, "answer text");
      const p = await pending(wid);
      if (p.kind !== "answer") throw new UsageError(`This step is waiting for a decision (${p.kind}), not an answer.`);
      await handle(wid).signal(answerSignal, { stepId: p.stepId, text });
      await settle(wid, p.stepId);
      break;
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e);
    if (e instanceof UsageError) console.error(msg);
    else if (/deadline|ECONNREFUSED|connect/i.test(msg)) console.error(`Cannot reach the Temporal server (${msg}). Is "temporal server start-dev" running?`);
    else if (/no.*worker|query.*timed? ?out/i.test(msg)) console.error(`No answer from the workflow (${msg}). Is "npm run worker" running?`);
    else console.error(msg);
    process.exit(1);
  });
