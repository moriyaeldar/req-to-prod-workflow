import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { saveTicket as save, listTickets, trackerDir, type Ticket } from "../tracker.js";

/**
 * The only write in the system. Idempotent by draft_id.
 * Kept apart from the agent activities so the approval checks can run it without a model key.
 * SIMULATE_FAIL_AFTER_WRITE=1 makes the first attempt for a draft throw right after the write,
 * so Temporal retries it; the retry finds the ticket and creates no duplicate.
 */
export async function saveTicket(t: Omit<Ticket, "saved_at">): Promise<{ created: boolean; total: number; trackerDir: string }> {
  const { created } = save(t);
  const dir = trackerDir();
  const marker = join(dir, `.failed-once-${t.draft_id}`);
  if (process.env.SIMULATE_FAIL_AFTER_WRITE === "1" && !existsSync(marker)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(marker, "");
    throw new Error("Simulated failure after the write");
  }
  return { created, total: listTickets().length, trackerDir: dir };
}
