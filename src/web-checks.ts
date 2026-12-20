/**
 * Offline checks of the web UI's server (npm run web), with no Temporal server and no model key.
 * The server is driven over real HTTP; behind it, a fake backend runs the real workflow code with
 * @temporalio/workflow swapped for src/temporal/mock-workflow.ts (as in src/workflow-sim.ts).
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { request } from "node:http";
import { createWebServer, listen, checkAction } from "./web/server.js";
import type { Backend } from "./web/backend.js";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "web-sim-"));
const src = readFileSync(here("./temporal/workflows.ts"), "utf8")
  .replace(`"@temporalio/workflow"`, JSON.stringify(pathToFileURL(here("./temporal/mock-workflow.ts")).href))
  .replace(`"../drafts.js"`, JSON.stringify(pathToFileURL(here("./drafts.ts")).href));
writeFileSync(join(dir, "wf.mts"), src);
const mock = await import(pathToFileURL(here("./temporal/mock-workflow.ts")).href);
const { requirementToProduction } = await import(pathToFileURL(join(dir, "wf.mts")).href);

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
let mode: Record<string, string> = {};
const out = (status: string) => ({ status, summary: "s", evidence_ids: ["SPEC-03#pagination"], next_action: "n", question: status === "needs_info" ? "Which service ID?" : null, risk_flags: [] });
const saved: any[] = [];
mock.acts.saveTicket = async (t: any) => {
  const created = !saved.some((x) => x.draft_id === t.draft_id);
  if (created) saved.push({ ...t, saved_at: new Date().toISOString() });
  return { created, total: saved.length, trackerDir: "memory" };
};
mock.acts.saveStepFile = async () => ({ file: "memory" });
mock.acts.runAgent = async (agent: string) => {
  await wait(5);
  return { output: out(mode[agent] ?? "recommend"), serviceId: "SVC-API", lookupOutcome: null, guardrails: [], valid: true };
};

// The mock runs one workflow at a time, which is all these checks need.
const runs = new Map<string, { requirement: string; done: boolean }>();
const signals: any[] = [];
const backend: Backend = {
  async start(id, requirement) {
    runs.set(id, { requirement, done: false });
    requirementToProduction(requirement).then(() => (runs.get(id)!.done = true));
  },
  async list() {
    return [...runs].map(([id, r]) => ({ id, status: r.done ? "COMPLETED" : "RUNNING", startTime: null, requirement: r.requirement, phase: mock.query("state").phase, pendingAgent: null, pendingKind: null }));
  },
  async state(id) {
    if (!runs.has(id)) throw Object.assign(new Error(`No run with ID ${id}.`), { status: 404 });
    return { state: mock.query("state"), requirement: runs.get(id)!.requirement };
  },
  async decide(_id, d) {
    signals.push(d);
    mock.signal("decide", d);
  },
  async answer(_id, a) {
    signals.push(a);
    mock.signal("answer", a);
  },
  tickets: () => saved,
};

let ok = true;
const check = (label: string, pass: boolean) => {
  console.log(`${pass ? "PASS" : "FAIL"}  ${label}`);
  ok &&= pass;
};

const server = createWebServer(backend, { operator: "moriya" });
const port = await listen(server, 0);
const base = `http://127.0.0.1:${port}`;
const call = async (path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(base + path, body === undefined ? { headers } : { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json().catch(() => null)) as any, text: res.headers.get("content-type")?.includes("html") ? "html" : "" };
};
const pendingOf = async (id: string) => {
  for (let i = 0; i < 50; i++) {
    const r = await call(`/api/runs/${id}`);
    if (r.body?.state?.pending) return r.body;
    if (r.body?.state && r.body.state.phase !== "running") return r.body;
    await wait(20);
  }
  throw new Error("the run never paused");
};

// The page itself
const page = await fetch(base + "/");
const html = await page.text();
check("GET / serves the page", page.status === 200 && html.includes('id="start-form"') && html.includes('id="pending-tpl"'));
check("the page puts model text in with textContent, never innerHTML", !/innerHTML/.test(html));

// Start and approve all the way to release
let r = await call("/api/runs", { requirement: "" });
check("empty requirement is refused", r.status === 400);
r = await call("/api/runs", { requirement: "For SVC-API: add pagination" });
const id = r.body?.id as string;
check(`start returns a run ID (${id})`, r.status === 201 && /^req-[0-9a-f]{8}-/.test(id));
let run = await pendingOf(id);
check("the run shows the pending analysis step with its output", run.state.pending.agent === "analysis" && run.state.pending.output.summary === "s" && run.requirement === "For SVC-API: add pagination" && run.outputDir.endsWith(id));
const runsList = await call("/api/runs");
check("the run list includes the run", runsList.body.runs.some((x: any) => x.id === id));

r = await call(`/api/runs/${id}/action`, { stepId: run.state.pending.stepId, action: "answer", text: "x" });
check("answer on an approval step is refused (400)", r.status === 400);
r = await call(`/api/runs/${id}/action`, { stepId: run.state.pending.stepId, action: "override", text: "x" });
check("override on a normal step is refused (400)", r.status === 400);
r = await call(`/api/runs/${id}/action`, { stepId: run.state.pending.stepId, action: "edit", text: "" });
check("edit without a summary is refused (400)", r.status === 400);
r = await call(`/api/runs/${id}/action`, { stepId: "old-step", action: "approve" });
check("a click on a step that is no longer pending is refused (409)", r.status === 409);
r = await call(`/api/runs/${id}/action`, { stepId: run.state.pending.stepId, action: "approve" }, { origin: "https://evil.example" });
check("an approval from another site is refused (403)", r.status === 403);
const plain = await fetch(`${base}/api/runs/${id}/action`, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ stepId: run.state.pending.stepId, action: "approve" }) });
const rebound = await new Promise<number>((res, rej) =>
  request({ host: "127.0.0.1", port, path: `/api/runs/${id}`, headers: { host: `evil.example:${port}` } }, (m) => (m.resume(), res(m.statusCode ?? 0))).on("error", rej).end(),
);
check("a request for another host name (DNS rebinding) is refused (403)", rebound === 403);
check("a non-JSON approval (a plain cross-site form) is refused (415)", plain.status === 415);
check("none of the refused requests reached the workflow", signals.length === 0);

r = await call(`/api/runs/${id}/action`, { stepId: run.state.pending.stepId, action: "edit", text: "Edited summary", nextAction: "Edited next" }, { origin: base });
run = await pendingOf(id);
check("edit sends the operator's summary and approves", r.status === 202 && signals[0]?.decision === "edit" && signals[0]?.by === "moriya" && run.state.approved[0]?.output.summary === "Edited summary" && run.state.approved[0]?.output.next_action === "Edited next");
for (let i = 0; i < 4 && run.state.pending; i++) {
  await call(`/api/runs/${id}/action`, { stepId: run.state.pending.stepId, action: "approve" });
  run = await pendingOf(id);
}
check(`four more approvals -> released (${run.state.phase})`, run.state.phase === "released");
const tracker = await call("/api/tracker");
check("the tracker view shows the release record", tracker.body.tickets.length === 1 && tracker.body.tickets[0].kind === "release" && tracker.body.tickets[0].approved_by === "moriya");
r = await call(`/api/runs/${id}/action`, { stepId: "release-5", action: "approve" });
check("an action on a finished run is refused (409)", r.status === 409);

// Escalation: the draft is shown, override needs a reason
mode = { analysis: "escalate" };
r = await call("/api/runs", { requirement: "For SVC-PAYMENTS: move money" });
const esc = r.body.id;
run = await pendingOf(esc);
check("an escalation shows the tracker record draft before approval", run.state.pending.kind === "escalation" && !!run.state.pending.draft?.draft_id);
r = await call(`/api/runs/${esc}/action`, { stepId: run.state.pending.stepId, action: "override", text: "" });
check("override without a reason is refused (400)", r.status === 400);
r = await call(`/api/runs/${esc}/action`, { stepId: run.state.pending.stepId, action: "override", text: "approved by compliance" });
run = await pendingOf(esc);
check("override with a reason continues the chain", r.status === 202 && run.state.pending?.agent === "design" && run.state.log.some((l: string) => l.includes("overridden")));
r = await call(`/api/runs/${esc}/action`, { stepId: run.state.pending.stepId, action: "reject", text: "not now" });
run = await pendingOf(esc);
check("reject stops the run and saves nothing", run.state.phase === "rejected" && saved.length === 1);

// A question and its answer
mode = { analysis: "needs_info" };
r = await call("/api/runs", { requirement: "Make the agent smarter." });
const q = r.body.id;
run = await pendingOf(q);
r = await call(`/api/runs/${q}/action`, { stepId: run.state.pending.stepId, action: "approve" });
check("approve on a question is refused (400)", r.status === 400);
const asked = run.state.pending.stepId;
mode = {};
r = await call(`/api/runs/${q}/action`, { stepId: asked, action: "answer", text: "Measured by fewer support tickets" });
run = await pendingOf(q);
check("answer reruns the agent with the answer", r.status === 202 && run.state.pending?.agent === "analysis" && run.state.pending.stepId !== asked && run.state.log.some((l: string) => l.includes("requester answered")));

r = await call("/api/runs/does-not-exist");
check("an unknown run gives 404", r.status === 404);

check("checkAction matches the CLI rules", checkAction({ kind: "answer" }, "reject", "") === null && checkAction({ kind: "escalation" }, "override", "why") === null && checkAction({ kind: "approval" }, "approve", "") === null);

server.close();
process.exit(ok ? 0 : 1);
