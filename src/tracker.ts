import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A record saved only after a human approves the draft. */
export type Ticket = {
  draft_id: string; // stable idempotency key
  kind: "follow_up" | "release";
  title: string;
  summary: string;
  reason: string;
  evidence_ids: string[];
  service_id: string | null;
  approved_by: string;
  saved_at: string;
};

const dir = () => process.env.TRACKER_DIR ?? "data/tracker";
const file = () => join(dir(), "tickets.json");

export function listTickets(): Ticket[] {
  return existsSync(file()) ? JSON.parse(readFileSync(file(), "utf8")) : [];
}

/** Saves a ticket once per draft_id. A second save of the same draft returns the existing ticket. */
export function saveTicket(t: Omit<Ticket, "saved_at">): { ticket: Ticket; created: boolean } {
  const tickets = listTickets();
  const existing = tickets.find((x) => x.draft_id === t.draft_id);
  if (existing) return { ticket: existing, created: false };
  const ticket = { ...t, saved_at: new Date().toISOString() };
  mkdirSync(dir(), { recursive: true });
  const tmp = file() + ".tmp";
  writeFileSync(tmp, JSON.stringify([...tickets, ticket], null, 2));
  renameSync(tmp, file()); // atomic replace
  return { ticket, created: true };
}
