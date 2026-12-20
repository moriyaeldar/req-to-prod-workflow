import { Connection, Client, WorkflowNotFoundError } from "@temporalio/client";
import { decideSignal, answerSignal, stateQuery, requirementToProduction, type State } from "../temporal/workflows.js";
import { TASK_QUEUE } from "../temporal/shared.js";
import { listTickets } from "../tracker.js";
import type { Backend, RunSummary } from "./backend.js";

const QUERY_TIMEOUT_MS = 4000;
/** Rejects with `message` if p takes longer than ms. (Promise.race also handles a late rejection of p.) */
const withTimeout = <T>(p: Promise<T>, ms: number, message: string) => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, rej) => (timer = setTimeout(() => rej(new Error(message)), ms)));
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
};

const memoRequirement = (memo: Record<string, unknown> | undefined) => (typeof memo?.requirement === "string" ? memo.requirement : null);

/** The web UI's link to Temporal: the same signals and query as the CLI (src/cli.ts). */
export async function temporalBackend(): Promise<Backend> {
  const connection = await Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "localhost:7233" });
  const client = new Client({ connection });
  const handle = (id: string) => client.workflow.getHandle(id);

  /** A running workflow answers the query (through the worker); a closed one also has its final state as its result. */
  async function readState(id: string): Promise<State> {
    const h = handle(id);
    const d = await h.describe();
    if (d.status.name === "COMPLETED") return (await h.result()) as State;
    return withTimeout(h.query(stateQuery), QUERY_TIMEOUT_MS, `Reading the run timed out after ${QUERY_TIMEOUT_MS} ms`);
  }

  return {
    async start(id, requirement) {
      await client.workflow.start(requirementToProduction, { taskQueue: TASK_QUEUE, workflowId: id, args: [requirement], memo: { requirement } });
    },
    async list() {
      const rows: RunSummary[] = [];
      const listing = (async () => {
        for await (const w of client.workflow.list({ query: `WorkflowType = "requirementToProduction"`, pageSize: 50 })) {
          rows.push({ id: w.workflowId, status: w.status.name, startTime: w.startTime?.toISOString() ?? null, requirement: memoRequirement(w.memo), phase: null, pendingAgent: null, pendingKind: null });
          if (rows.length >= 50) break;
        }
      })();
      // Without a Temporal server the client keeps retrying for about 20 s; answer sooner.
      await withTimeout(listing, 8000, "UNAVAILABLE: no answer from the Temporal server within 8 s");
      rows.sort((a, b) => (b.startTime ?? "").localeCompare(a.startTime ?? ""));
      // The phase of each running run, read in parallel; a run that does not answer quickly just shows its Temporal status.
      await Promise.all(
        rows.map(async (r) => {
          if (r.status !== "RUNNING" && r.status !== "COMPLETED") return;
          try {
            const s = await withTimeout(readState(r.id), 2000, "query timed out");
            r.phase = s.phase;
            r.pendingAgent = s.pending?.agent ?? null;
            r.pendingKind = s.pending?.kind ?? null;
          } catch {
            /* leave the phase empty */
          }
        }),
      );
      return rows;
    },
    async state(id) {
      try {
        const [state, d] = await Promise.all([readState(id), handle(id).describe()]);
        return { state, requirement: memoRequirement(d.memo) };
      } catch (e) {
        if (e instanceof WorkflowNotFoundError) throw Object.assign(new Error(`No run with ID ${id}.`), { status: 404 });
        throw e;
      }
    },
    async decide(id, d) {
      await handle(id).signal(decideSignal, d);
    },
    async answer(id, a) {
      await handle(id).signal(answerSignal, a);
    },
    tickets: listTickets,
  };
}
