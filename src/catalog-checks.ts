/**
 * Checks the service lookup end to end: client -> MCP server -> HTTP catalog on localhost.
 * Starts its own catalog on a free port, so it needs no other terminal and no model key.
 * found, not_found, a real timeout (slow catalog) and catalog down must each give the right outcome.
 */
import type { Server } from "node:http";
import { startCatalog } from "./catalog/server.js";

process.env.CATALOG_TIMEOUT_MS = "1000";
const { lookupService, closeMcp } = await import("./mcp/client.js");

const portOf = (s: Server) => (s.address() as { port: number }).port;
const stop = (s: Server) => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()); });
const results: [string, string, string][] = [];

const fast = await startCatalog({ port: 0 });
process.env.CATALOG_URL = `http://127.0.0.1:${portOf(fast)}`;
results.push(["SVC-API (exists)", (await lookupService("SVC-API")).outcome, "found"]);
results.push(["SVC-WATCH (unknown)", (await lookupService("SVC-WATCH")).outcome, "not_found"]);
await closeMcp();
await stop(fast);

const slow = await startCatalog({ port: 0, delayMs: 2500 });
process.env.CATALOG_URL = `http://127.0.0.1:${portOf(slow)}`;
results.push(["SVC-API, catalog slower than 1000 ms", (await lookupService("SVC-API")).outcome, "timeout"]);
await closeMcp();
await stop(slow);

// The slow catalog's port is closed now: nothing is listening there.
results.push(["SVC-API, catalog not running", (await lookupService("SVC-API")).outcome, "error"]);
await closeMcp();

let ok = true;
for (const [name, got, want] of results) {
  const pass = got === want;
  ok &&= pass;
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}: ${got} (expected ${want})`);
}
if (!ok) process.exit(1);
