/**
 * Read-only MCP server over mock/services.json. One tool: lookup_service.
 * Run on its own with: npx tsx src/mcp/server.ts (stdio transport).
 * Set MCP_SIMULATE_DELAY_MS to make every lookup slow, to exercise the client's timeout.
 */
import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

type Service = { service_id: string; system: string; name: string; owner_team: string; last_test_run: string; touches: string[]; dependencies: string[] };
const services: Service[] = JSON.parse(readFileSync(new URL("../../mock/services.json", import.meta.url), "utf8"));
const delay = Number(process.env.MCP_SIMULATE_DELAY_MS ?? 0);

const server = new McpServer({ name: "orbit-service-catalog", version: "1.0.0" });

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
    const found = services.find((s) => s.service_id === service_id.toUpperCase());
    const result = found ? { outcome: "found", service: found } : { outcome: "not_found", service_id };
    return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
  },
);

await server.connect(new StdioServerTransport());
