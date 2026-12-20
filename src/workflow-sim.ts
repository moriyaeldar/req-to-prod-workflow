/**
 * Offline simulation of the Temporal workflow's logic (no Temporal server, no model key).
 * Loads src/temporal/workflows.ts with @temporalio/workflow swapped for src/temporal/mock-workflow.ts,
 * stubs the two activities, and drives the approve / answer / override / reject / failure paths.
 * This checks the workflow's decisions, not Temporal itself (replay, restarts and retries need a real server).
 */
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { extractServiceId } from "./mcp/client.js";
import { show } from "./cli.js";
import { stepFileName, renderStep, saveStepFile, runOutputDir } from "./step-files.js";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "wf-sim-"));
const src = readFileSync(here("./temporal/workflows.ts"), "utf8")
  .replace(`"@temporalio/workflow"`, JSON.stringify(pathToFileURL(here("./temporal/mock-workflow.ts")).href))
  .replace(`"../drafts.js"`, JSON.stringify(pathToFileURL(here("./drafts.ts")).href));
writeFileSync(join(dir, "wf.mts"), src);
const mock = await import(pathToFileURL(here("./temporal/mock-workflow.ts")).href);
const { requirementToProduction } = await import(pathToFileURL(join(dir, "wf.mts")).href);
const { acts, signal, query } = mock;

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const out = (status: string) => ({ status, summary: "s", evidence_ids: ["X#y"], next_action: "n", question: status === "needs_info" ? "Which service ID?" : null, risk_flags: [] });
const saved: any[] = [];
let mode: Record<string, string> = {};
acts.saveTicket = async (t: any) => {
  const created = !saved.some((x) => x.draft_id === t.draft_id);
  if (created) saved.push(t);
  return { created, total: saved.length, trackerDir: "memory" };
};
const files = new Map<string, string>(); // file name -> last outcome written
acts.saveStepFile = async (r: any) => {
  files.set(stepFileName(r.stepId, r.agent), r.outcome);
  return { file: "memory" };
};
acts.runAgent = async (agent: string, req: string) => {
  await wait(5);
  if (mode[agent] === "throw") throw new Error("boom");
  if (agent === "analysis") {
    const id = extractServiceId(req);
    return { output: out(id === "SVC-WATCH" ? "needs_info" : mode.analysis ?? "recommend"), serviceId: id, lookupOutcome: null, guardrails: [], valid: true };
  }
  return { output: out(mode[agent] ?? "recommend"), serviceId: null, lookupOutcome: null, guardrails: [], valid: true };
};

let ok = true;
const check = (label: string, pass: boolean) => {
  console.log(`${pass ? "PASS" : "FAIL"}  ${label}`);
  ok &&= pass;
};
let shownSteps = 0;
const agentsShown = new Set<string>();
const kindsShown = new Set<string>();
/** Renders a state through the operator CLI's display, as the operator would see it. Throws if the display crashes. */
function render(s: any) {
  const log = console.log;
  console.log = () => {};
  try {
    show(s);
  } finally {
    console.log = log;
  }
  if (s.pending) { shownSteps++; agentsShown.add(s.pending.agent); kindsShown.add(s.pending.kind); }
}
async function drive(p: Promise<any>, action: (s: any) => [string, any], n = 12) {
  for (let i = 0; i < n; i++) {
    await wait();
    const s = query("state");
    render(s);
    if (s.pending) signal(...action(s));
  }
  const final = await p;
  render(final);
  return final;
}
const approveAll = (s: any): [string, any] => ["decide", { stepId: s.pending.stepId, decision: "approve", by: "op" }];
const reset = (m: Record<string, string>) => { mode = m; saved.length = 0; files.clear(); };

reset({});
let p = requirementToProduction("For SVC-API: add pagination");
await wait();
let s = query("state");
signal("decide", { stepId: s.pending.stepId, decision: "approve", by: "op" });
s = query("state");
check("phase is running right after a decision", s.phase === "running" && s.pending === null);
let r = await drive(p, approveAll);
check(`five approvals -> released, one release record (${r.phase}, ${saved.length})`, r.phase === "released" && saved.length === 1 && saved[0].kind === "release");
check(`one draft file per agent, each with its decision (${[...files.keys()].join(", ")})`,
  ["01-analysis.md", "02-design.md", "03-build.md", "04-review.md", "05-release.md"].every((f) => files.get(f)?.startsWith("approved by op")));

reset({});
p = requirementToProduction("For SVC-WATCH: show the budget");
r = await drive(p, (s) => (s.pending.kind === "answer" ? ["answer", { stepId: s.pending.stepId, text: "I meant SVC-WEB" }] : approveAll(s)));
check(`answer with another service ID corrects it (${r.serviceId})`, r.phase === "released" && r.serviceId === "SVC-WEB");

reset({ build: "escalate" });
p = requirementToProduction("For SVC-API: add pagination");
r = await drive(p, (s) => ["decide", { stepId: s.pending.stepId, decision: s.pending.kind === "escalation" ? "override" : "approve", by: "op" }]);
check("override on an escalation continues to release", r.phase === "released" && r.log.some((l: string) => l.includes("overridden")));

reset({ analysis: "escalate" });
p = requirementToProduction("For SVC-PAYMENTS: move money");
await wait();
s = query("state");
const shown = s.pending.draft;
check("escalation shows the full draft before approval", !!shown?.title && !!shown?.reason && shown?.service_id === "SVC-PAYMENTS");
r = await drive(p, approveAll);
check("approved escalation saves exactly the draft that was shown", r.phase === "escalated" && saved.length === 1 && saved[0].draft_id === shown.draft_id);

reset({});
p = requirementToProduction("For SVC-API: add pagination");
await wait();
s = query("state");
signal("decide", { stepId: s.pending.stepId, decision: "override", by: "op" });
signal("decide", { stepId: "stale-step", decision: "approve", by: "op" });
s = query("state");
check("override on a normal step and a stale signal are ignored", s.phase === "waiting" && s.log.filter((l: string) => l.startsWith("ignored")).length === 2);
signal("decide", { stepId: s.pending.stepId, decision: "reject", by: "op" });
r = await p;
check("reject saves nothing", r.phase === "rejected" && saved.length === 0);
check("the rejected step's draft file records the rejection", files.get("01-analysis.md")?.startsWith("rejected by op") === true);

reset({});
p = requirementToProduction("For SVC-WATCH: show the budget");
await wait();
s = query("state");
signal("decide", { stepId: s.pending.stepId, decision: "reject", by: "op" });
r = await p;
check("reject while a question is open ends the run", r.phase === "rejected" && saved.length === 0);

reset({});
p = requirementToProduction("For SVC-WATCH: show the budget");
r = await drive(p, (s) => (s.pending.kind === "answer" ? ["answer", { stepId: s.pending.stepId, text: "not sure" }] : approveAll(s)), 20);
check(`more than 3 questions -> escalation (${r.phase})`, r.phase === "escalated" && r.log.some((l: string) => l.includes("question limit")));

reset({ design: "throw" });
p = requirementToProduction("For SVC-API: add pagination");
r = await drive(p, approveAll);
check("a failed agent stops the run cleanly, nothing saved", r.phase === "stopped" && saved.length === 0);

reset({ release: "escalate" });
p = requirementToProduction("For SVC-API: add pagination");
r = await drive(p, (s) => ["decide", { stepId: s.pending.stepId, decision: s.pending.kind === "escalation" ? "override" : "approve", by: "op" }]);
check("overridden release escalation still saves a release record", r.phase === "released" && saved[0]?.kind === "release");

check(`CLI display rendered ${shownSteps} pending steps without error (agents: ${[...agentsShown].join(", ")}; kinds: ${[...kindsShown].join(", ")})`,
  ["analysis", "design", "build", "review", "release"].every((a) => agentsShown.has(a)) && ["approval", "answer", "escalation"].every((k) => kindsShown.has(k)));

// A workflow started by an older worker has a smaller pending state (no guardrails, fallback or draft).
let oldShapeOk = true;
try {
  render({ phase: "waiting", log: ["analysis: recommend"], approved: [], pending: { stepId: "analysis-1", agent: "analysis", kind: "approval", output: { status: "recommend", summary: "s", evidence_ids: ["SPEC-03#pagination"], next_action: "n", question: null, risk_flags: [] }, draftId: "DRAFT-x" } });
  render({ phase: "waiting", log: [], pending: { stepId: "x", agent: "design", kind: "approval", output: {} } });
} catch (e) {
  oldShapeOk = false;
  console.error(e);
}
check("CLI display handles a state from an older worker", oldShapeOk);

// The real file writer: writing the same step twice replaces the file (a retry creates no duplicate).
process.env.OUTPUT_DIR = mkdtempSync(join(tmpdir(), "wf-out-"));
const rec = { workflowId: "req-sim", requirement: "For SVC-API: add pagination", stepId: "build-3", agent: "build", kind: "approval" as const, output: out("recommend") as any, guardrails: [], fallback: false, outcome: "waiting for a decision" };
await saveStepFile(rec);
const { file } = await saveStepFile({ ...rec, outcome: "approved by op" });
const written = readFileSync(file, "utf8");
check(`draft file written to ${file} and rewritten on retry`, file.endsWith("03-build.md") && written === renderStep({ ...rec, outcome: "approved by op" }) && readdirSync(runOutputDir("req-sim")).sort().join(",") === "03-build.md,requirement.md");

process.exit(ok ? 0 : 1);
