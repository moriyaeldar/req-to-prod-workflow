/**
 * Read-only MCP server over the local service catalog (src/catalog/server.ts). One tool: lookup_service.
 * It fetches GET {CATALOG_URL}/services/:id over HTTP (default http://localhost:4100), with a timeout
 * (CATALOG_TIMEOUT_MS, default 2000, below the client's MCP_TIMEOUT_MS so the outcome stays clear).
 * Run on its own with: npx tsx src/mcp/server.ts (stdio transport).
 * MCP_SIMULATE_DELAY_MS still slows every lookup inside this server, to exercise the client's timeout.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const CATALOG_URL = (process.env.CATALOG_URL || "http://localhost:4100").replace(/\/$/, "");
const FETCH_TIMEOUT_MS = Number(process.env.CATALOG_TIMEOUT_MS || 2000);
const delay = Number(process.env.MCP_SIMULATE_DELAY_MS ?? 0);

type Result =
  | { outcome: "found"; service: Record<string, unknown> }
  | { outcome: "not_found"; service_id: string }
  | { outcome: "timeout" | "error"; service_id: string; error: string };

async function fetchService(service_id: string): Promise<Result> {
  const url = `${CATALOG_URL}/services/${encodeURIComponent(service_id)}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (res.status === 404) return { outcome: "not_found", service_id };
    if (!res.ok) return { outcome: "error", service_id, error: `Catalog answered HTTP ${res.status}.` };
    return { outcome: "found", service: (await res.json()) as Record<string, unknown> };
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    if (name === "TimeoutError" || name === "AbortError")
      return { outcome: "timeout", service_id, error: `Catalog did not answer within ${FETCH_TIMEOUT_MS} ms.` };
    return { outcome: "error", service_id, error: `Cannot reach the service catalog at ${CATALOG_URL} (is npm run catalog running?).` };
  }
}

const server = new McpServer({ name: "orbit-service-catalog", version: "1.1.0" });

server.registerTool(
  "lookup_service",
  {
    title: "Look up a service",
    description: "Read-only lookup of one service in the Orbit service catalog by its service ID (for example SVC-API).",
    inputSchema: { service_id: z.string().regex(/^SVC-[A-Z0-9-]+$/) },
    annotations: { readOnlyHint: true },
  },
  async ({ service_id }) => {
    if (delay) await new Promise((r) => setTimeout(r, delay));
    const result = await fetchService(service_id.toUpperCase());
    return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
  },
);

await server.connect(new StdioServerTransport());
