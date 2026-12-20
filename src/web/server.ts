/**
 * Local web UI for the operator: the same actions as the CLI (start, status, approve, edit, reject,
 * override, answer, tracker), as buttons in a browser. Run with: npm run web   (WEB_PORT, default 4300)
 *
 * Like the CLI, the browser only sends the operator's decision; the workflow still checks that it is for
 * the step that is waiting. The server listens on 127.0.0.1 only, and it accepts a change only as a JSON
 * request from its own page, so another web site open in the same browser cannot approve anything.
 *
 *   GET  /                       the page (src/web/index.html)
 *   GET  /api/runs               the runs, newest first
 *   POST /api/runs               { requirement }  -> { id }
 *   GET  /api/runs/:id           { id, requirement, state, outputDir }
 *   POST /api/runs/:id/action    { stepId, action, text? }   action: approve | edit | reject | override | answer
 *   GET  /api/tracker            { dir, tickets }
 */
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Decision, Pending } from "../temporal/workflows.js";
import { newRunId } from "../temporal/shared.js";
import { trackerDir } from "../tracker.js";
import { runOutputDir } from "../step-files.js";
import type { Backend } from "./backend.js";

export const ACTIONS = ["approve", "edit", "reject", "override", "answer"] as const;
export type Action = (typeof ACTIONS)[number];

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/**
 * The CLI's rules for which action fits the waiting step. Returns the error to show, or null if allowed.
 * The workflow enforces the same rules again; checking here gives the operator a clear message.
 */
export function checkAction(p: Pick<Pending, "kind">, action: Action, text: string): string | null {
  if (p.kind === "answer" && action !== "answer" && action !== "reject") return "This step is waiting for the requester's answer: answer it, or reject.";
  if (action === "answer" && p.kind !== "answer") return `This step is waiting for a decision (${p.kind}), not an answer.`;
  if (action === "override" && p.kind !== "escalation") return "Override is only for an escalation; use approve.";
  if (action === "edit" && !text) return "Write the new summary first.";
  if (action === "override" && !text) return "Write the reason for the override first.";
  if (action === "answer" && !text) return "Write the answer first.";
  return null;
}

const MAX_BODY = 64 * 1024;
async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!(req.headers["content-type"] ?? "").startsWith("application/json")) throw new HttpError(415, "Send JSON.");
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, "Request too large.");
    chunks.push(c as Buffer);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    if (v && typeof v === "object" && !Array.isArray(v)) return v;
  } catch {
    /* fall through */
  }
  throw new HttpError(400, "The request body is not a JSON object.");
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/**
 * A change must come from this page: the browser sends Origin on a POST, and it must be this server.
 * The Host must also be localhost, so a site that points its own name at 127.0.0.1 (DNS rebinding) is refused.
 */
function checkOrigin(req: IncomingMessage) {
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? "")) throw new HttpError(403, "Open the page as http://localhost.");
  const origin = req.headers.origin;
  if (origin && origin !== `http://${req.headers.host}`) throw new HttpError(403, "Requests from other sites are refused.");
}

/** Turns a Temporal error into a message the operator can act on. */
export function explain(e: unknown): { status: number; message: string } {
  if (e instanceof HttpError) return { status: e.status, message: e.message };
  const status = typeof (e as { status?: unknown })?.status === "number" ? (e as { status: number }).status : 500;
  const msg = e instanceof Error ? e.message : String(e);
  // Temporal wraps the network error ("Failed to list workflows" <- "14 UNAVAILABLE ..."), so read the causes too.
  const chain: string[] = [];
  for (let c: unknown = e; c && chain.length < 5; c = (c as { cause?: unknown }).cause) chain.push(c instanceof Error ? c.message : String(c));
  if (/ECONNREFUSED|deadline|UNAVAILABLE|Failed to connect/i.test(chain.join(" | "))) return { status: 503, message: `Cannot reach the Temporal server (${chain.at(-1)}). Is "temporal server start-dev" running?` };
  if (/timed out|no.*worker/i.test(msg)) return { status: 504, message: `No answer from the workflow (${msg}). Is "npm run worker" running?` };
  if (/not found/i.test(msg)) return { status: 404, message: msg };
  return { status, message: msg };
}

export function createWebServer(backend: Backend, opts: { operator: string; html?: string }): Server {
  const html = opts.html ?? readFileSync(new URL("./index.html", import.meta.url), "utf8");
  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };

  async function route(req: IncomingMessage, res: ServerResponse) {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    const method = req.method ?? "GET";
    checkOrigin(req);

    if (method === "GET" && (path === "/" || path === "/index.html")) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY" });
      return res.end(html);
    }
    if (method === "GET" && path === "/api/config") return send(res, 200, { operator: opts.operator, trackerDir: trackerDir() });
    if (method === "GET" && path === "/api/tracker") return send(res, 200, { dir: trackerDir(), tickets: backend.tickets() });
    if (path === "/api/runs") {
      if (method === "GET") return send(res, 200, { runs: await backend.list() });
      if (method === "POST") {
        const requirement = str((await readJson(req)).requirement);
        if (!requirement) throw new HttpError(400, "Write the requirement first.");
        const id = newRunId(requirement);
        await backend.start(id, requirement);
        return send(res, 201, { id });
      }
    }
    const m = path.match(/^\/api\/runs\/([A-Za-z0-9._-]+)(\/action)?$/);
    if (m) {
      const id = m[1];
      if (method === "GET" && !m[2]) {
        const { state, requirement } = await backend.state(id);
        return send(res, 200, { id, requirement, state, outputDir: runOutputDir(id) });
      }
      if (method === "POST" && m[2]) {
        const body = await readJson(req);
        const action = str(body.action) as Action;
        const text = str(body.text);
        const nextAction = str(body.nextAction);
        if (!ACTIONS.includes(action)) throw new HttpError(400, `Unknown action "${action}".`);
        const { state } = await backend.state(id);
        const p = state.pending;
        if (!p) throw new HttpError(409, `Nothing is waiting for a decision in this run (phase ${state.phase}).`);
        // The page sends the step it showed; a click on a step that was already decided is refused, not applied to the next one.
        if (str(body.stepId) !== p.stepId) throw new HttpError(409, "This step was already decided. The page now shows the current step.");
        const problem = checkAction(p, action, text);
        if (problem) throw new HttpError(400, problem);
        if (action === "answer") await backend.answer(id, { stepId: p.stepId, text });
        else {
          const d: Decision = {
            stepId: p.stepId,
            decision: action,
            by: opts.operator,
            ...(action === "edit" ? { editedSummary: text, ...(nextAction ? { editedNextAction: nextAction } : {}) } : {}),
            ...((action === "reject" || action === "override") && text ? { note: text } : {}),
          };
          await backend.decide(id, d);
        }
        return send(res, 202, { ok: true });
      }
    }
    throw new HttpError(404, "Not found.");
  }

  return createServer((req, res) => {
    route(req, res).catch((e: unknown) => {
      const { status, message } = explain(e);
      if (status >= 500) console.error(`[web] ${req.method} ${req.url}: ${message}`);
      if (!res.headersSent) send(res, status, { error: message });
      else res.end();
    });
  });
}

export function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    // 127.0.0.1 only: the approval page is never exposed to the network.
    server.listen(port, "127.0.0.1", () => {
      const a = server.address();
      resolve(typeof a === "object" && a ? a.port : port);
    });
  });
}
