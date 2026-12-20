import { createHash } from "node:crypto";

/** Shared by the worker, the CLI and the web UI so the task queue name cannot drift. */
export const TASK_QUEUE = "req-to-prod";

/** A readable, unique workflow ID for a new run (the same scheme for the CLI and the web UI). */
export const newRunId = (requirement: string) =>
  `req-${createHash("sha256").update(requirement).digest("hex").slice(0, 8)}-${Date.now().toString(36)}`;
