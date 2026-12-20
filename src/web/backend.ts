import type { Decision, State } from "../temporal/workflows.js";
import type { Ticket } from "../tracker.js";

/** One row of the run list. */
export type RunSummary = {
  id: string;
  /** Temporal's execution status: RUNNING, COMPLETED, FAILED, TERMINATED, ... */
  status: string;
  startTime: string | null;
  requirement: string | null;
  /** The workflow's own phase and pending step, when it could be read quickly. */
  phase: State["phase"] | null;
  pendingAgent: string | null;
  pendingKind: string | null;
};

/**
 * What the web server needs from Temporal. src/web/temporal-backend.ts is the real one;
 * src/web-checks.ts drives the server with an in-process fake.
 */
export interface Backend {
  start(id: string, requirement: string): Promise<void>;
  list(): Promise<RunSummary[]>;
  state(id: string): Promise<{ state: State; requirement: string | null }>;
  decide(id: string, d: Decision): Promise<void>;
  answer(id: string, a: { stepId: string; text: string }): Promise<void>;
  tickets(): Ticket[];
}
