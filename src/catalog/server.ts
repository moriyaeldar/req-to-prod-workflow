/**
 * Local service catalog: a small HTTP server on localhost that serves mock/services.json.
 * The read-only MCP server fetches from it, so a lookup is a real call to another service.
 * Run with: npm run catalog   (CATALOG_PORT, default 4100)
 * CATALOG_SIMULATE_DELAY_MS makes every answer slow, to show a real timeout.
 *
 *   GET /services        -> 200, the whole catalog
 *   GET /services/:id    -> 200 with the service, or 404 { error: "not_found" }
 */
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { pathToFileURL } from "node:url";

type Service = { service_id: string };

export function startCatalog(opts: { port?: number; delayMs?: number } = {}): Promise<Server> {
  const services: Service[] = JSON.parse(readFileSync(new URL("../../mock/services.json", import.meta.url), "utf8"));
  const delay = opts.delayMs ?? Number(process.env.CATALOG_SIMULATE_DELAY_MS ?? 0);
  const server = createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (delay) await new Promise((r) => setTimeout(r, delay));
    if (res.destroyed) return;
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    console.log(`[catalog] ${req.method} ${path}`);
    if (req.method !== "GET") return send(405, { error: "read_only" });
    if (path === "/services") return send(200, services);
    const m = path.match(/^\/services\/([^/]+)$/);
    if (!m) return send(404, { error: "unknown_path" });
    const id = decodeURIComponent(m[1]).toUpperCase();
    const found = services.find((s) => s.service_id === id);
    return found ? send(200, found) : send(404, { error: "not_found", service_id: id });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    // 127.0.0.1 only: the catalog is never exposed to the network.
    server.listen(opts.port ?? Number(process.env.CATALOG_PORT ?? 4100), "127.0.0.1", () => resolve(server));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const server = await startCatalog();
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : "?";
  console.log(`Service catalog on http://localhost:${port}/services (Ctrl+C to stop)`);
}
