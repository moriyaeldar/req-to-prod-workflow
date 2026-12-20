/**
 * Operator CLI. Approvals come only from these commands (or the same actions in the web UI, npm run web),
 * never from requirement text or model output.
 *   start "<requirement>"           start a workflow, prints its ID
 *   status <id>                     show the pending step and the log
 *   approve <id>                    approve the pending step
 *   edit <id> "<summary>"           replace the pending step's summary, then approve
 *   reject <id> ["<reason>"]        reject (also while a question is open); nothing is saved
 *   override <id> "<reason>"        continue past an escalation, on the operator's responsibility
 *   answer <id> "<text>"            answer a needs_info question
 *   tracker                         list saved tickets
 * Every agent's draft is also saved as a file in output/<id>/ (the CLI prints the folder).
 */
import "dotenv/config";
import { Connection, Client } from "@temporalio/client";
import { pathToFileURL } from "node:url";
import { decideSignal, answerSignal, stateQuery, requirementToProduction, type State } from "./temporal/workflows.js";
import { TASK_QUEUE, newRunId } from "./temporal/shared.js";
import { listTickets, trackerDir } from "./tracker.js";
import { printDraft } from "./drafts.js";
import { runOutputDir } from "./step-files.js";

const USAGE = `Commands:
  start "<requirement>" | status <id> | approve <id> | edit <id> "<summary>" | reject <id> ["<reason>"]
  override <id> "<reason>" | answer <id> "<text>" | tracker`;

class UsageError extends Error {}
const need = (v: string | undefined, what: string) => {
  if (!v?.trim()) throw new UsageError(`Missing ${what}.\n${USAGE}`);
  return v;
};

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

/**
 * Prints the workflow state. Every field is read defensively: a workflow started by an older worker
 * (before a code update) has a smaller state, and the operator must still be able to see and decide on it.
 */
export function show(s: State) {
  console.log(`phase: ${s.phase}`);
  for (const l of list(s.log)) console.log(`  ${l}`);
  const p = s.pending;
  if (!p) return;
  const o = (p.output ?? {}) as Partial<State["pending"] & {}>["output"] & Record<string, unknown>;
  const risks = list(o?.risk_flags);
  console.log(`\npending ${p.kind} for ${p.agent} (step ${p.stepId})${p.fallback ? "  [model fallback: no automatic result]" : ""}`);
  console.log(`  status:   ${o?.status ?? "?"}`);
  console.log(`  summary:  ${o?.summary ?? ""}`);
  console.log(`  next:     ${o?.next_action ?? ""}`);
  console.log(`  evidence: ${list(o?.evidence_ids).join(", ") || "none"}`);
  if (risks.length) console.log(`  risks:    ${risks.join(", ")}`);
  if (o?.question) console.log(`  question: ${o.question}`);
  const guardrails = list(p.guardrails);
  if (guardrails.length) console.log(`  guardrails: ${guardrails.join("; ")}`);
  if (s.serviceId) console.log(`  service:  ${s.serviceId}`);
  if (p.draft) console.log(`\nIf approved, this record is saved to the tracker:\n${printDraft({ ...p.draft, evidence_ids: list(p.draft.evidence_ids) })}`);
  if (p.guardrails === undefined) console.log(`\nNote: this workflow was started by an older worker. Restart "npm run worker" after pulling new code, then start a new run.`);
  console.log(`\nNext: ${p.kind === "answer" ? 'answer <id> "<text>" (or reject <id>)' : p.kind === "escalation" ? "approve | edit | reject | override" : "approve | edit | reject"}`);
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
  /** Shows the state and where the worker saves this run's draft files. */
  const showRun = (wid: string, s: State) => {
    show(s);
    console.log(`\nDraft files: ${runOutputDir(wid)}`);
  };

  async function settle(wid: string, previousStep: string | null) {
    for (let i = 0; i < 180; i++) {
      const s = await handle(wid).query(stateQuery);
      if (s.phase !== "running" && (s.pending?.stepId ?? null) !== previousStep) return showRun(wid, s);
      if (s.phase !== "running" && s.phase !== "waiting") return showRun(wid, s);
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
      const wid = newRunId(requirement);
      // The memo lets the web UI show the requirement in its run list.
      await client.workflow.start(requirementToProduction, { taskQueue: TASK_QUEUE, workflowId: wid, args: [requirement], memo: { requirement } });
      console.log(`started ${wid}`);
      await settle(wid, null);
      break;
    }
    case "status": {
      const wid = need(id, "workflow ID");
      showRun(wid, await handle(wid).query(stateQuery));
      break;
    }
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

// Run only as the entry point (npm run cli), so the workflow simulation can import show().
const isEntry = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntry) main()
  .then(() => process.exit(0))
  .catch((e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e);
    if (e instanceof UsageError) console.error(msg);
    else if (/deadline|ECONNREFUSED|connect/i.test(msg)) console.error(`Cannot reach the Temporal server (${msg}). Is "temporal server start-dev" running?`);
    else if (/no.*worker|query.*timed? ?out/i.test(msg)) console.error(`No answer from the workflow (${msg}). Is "npm run worker" running?`);
    else console.error(msg);
    process.exit(1);
  });
