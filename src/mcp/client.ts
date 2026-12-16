import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

export type Lookup =
  | { service_id: string; outcome: "found"; service: Record<string, unknown> }
  | { service_id: string; outcome: "not_found" }
  | { service_id: string; outcome: "timeout" | "error"; error: string };

const TIMEOUT_MS = Number(process.env.MCP_TIMEOUT_MS ?? 3000);
let client: Client | null = null;

async function connect(): Promise<Client> {
  if (client) return client;
  const c = new Client({ name: "req-to-prod", version: "1.0.0" });
  await c.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["--import", "tsx", new URL("./server.ts", import.meta.url).pathname],
      env: { ...process.env } as Record<string, string>,
      stderr: "inherit",
    }),
  );
  client = c;
  return c;
}

/** Calls the MCP lookup_service tool. Never throws: a slow or failed call returns outcome timeout/error. */
export async function lookupService(service_id: string): Promise<Lookup> {
  try {
    const c = await connect();
    const res = await c.callTool({ name: "lookup_service", arguments: { service_id } }, undefined, { timeout: TIMEOUT_MS });
    const data = res.structuredContent as { outcome: string; service?: Record<string, unknown> };
    if (data.outcome === "found") return { service_id, outcome: "found", service: data.service! };
    return { service_id, outcome: "not_found" };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { service_id, outcome: /timed? ?out/i.test(msg) ? "timeout" : "error", error: msg };
  }
}

export async function closeMcp() {
  await client?.close();
  client = null;
}

/** Finds the service ID a requirement names, e.g. "For SVC-API: ...". */
export const extractServiceId = (text: string) => text.match(/\bSVC-[A-Z0-9]+\b/)?.[0] ?? null;
