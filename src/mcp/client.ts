import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";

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
      // fileURLToPath, not URL.pathname: pathname breaks on paths with spaces and on Windows.
      args: ["--import", "tsx", fileURLToPath(new URL("./server.ts", import.meta.url))],
      // The read-only server needs no secrets: pass only what it uses, never GEMINI_API_KEY.
      env: {
        PATH: process.env.PATH ?? "",
        MCP_SIMULATE_DELAY_MS: process.env.MCP_SIMULATE_DELAY_MS ?? "0",
        CATALOG_URL: process.env.CATALOG_URL ?? "",
        CATALOG_TIMEOUT_MS: process.env.CATALOG_TIMEOUT_MS ?? "",
      },
      stderr: "inherit",
    }),
  );
  // If the server process dies, reconnect on the next call instead of failing every call after it.
  c.onclose = () => {
    if (client === c) client = null;
  };
  client = c;
  return c;
}

/** Calls the MCP lookup_service tool. Never throws: a slow or failed call returns outcome timeout/error. */
export async function lookupService(service_id: string): Promise<Lookup> {
  try {
    const c = await connect();
    const res = await c.callTool({ name: "lookup_service", arguments: { service_id } }, undefined, { timeout: TIMEOUT_MS });
    if (res.isError || !res.structuredContent) {
      const text = (res.content as { type: string; text?: string }[] | undefined)?.map((c) => c.text ?? "").join(" ");
      return { service_id, outcome: "error", error: text || "The lookup tool returned an error." };
    }
    const data = res.structuredContent as { outcome: string; service?: Record<string, unknown>; error?: string };
    if (data.outcome === "found") return { service_id, outcome: "found", service: data.service! };
    if (data.outcome === "not_found") return { service_id, outcome: "not_found" };
    // The server could not get an answer from the catalog (slow or not running).
    return { service_id, outcome: data.outcome === "timeout" ? "timeout" : "error", error: data.error ?? "Catalog lookup failed." };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/not connected|closed/i.test(msg)) client = null;
    return { service_id, outcome: /timed? ?out/i.test(msg) ? "timeout" : "error", error: msg };
  }
}

export async function closeMcp() {
  await client?.close();
  client = null;
}

const SVC_ID = /\bSVC-[A-Z0-9]+(?:-[A-Z0-9]+)*\b/gi;

/**
 * Finds the service ID a requirement names, e.g. "For SVC-API: ...": the first one in the requirement.
 * If a requester's answer appended by the workflow ("Requester's answer to ...") names an ID, the latest
 * such answer wins, so "I meant SVC-WEB" corrects it. A requirement that mentions a second service keeps the first.
 */
export function extractServiceId(text: string): string | null {
  const [requirement, ...answers] = text.split(/\nRequester's answer to /);
  for (const a of answers.reverse()) {
    const ids = [...a.matchAll(SVC_ID)];
    if (ids.length) return ids.at(-1)![0].toUpperCase();
  }
  return requirement.match(new RegExp(SVC_ID.source, "i"))?.[0].toUpperCase() ?? null;
}
