/** Entry point for npm run web: connects to Temporal and serves the operator page on http://localhost:4300. */
import "dotenv/config";
import { temporalBackend } from "./temporal-backend.js";
import { createWebServer, listen, explain } from "./server.js";

const operator = process.env.OPERATOR ?? process.env.USER ?? process.env.USERNAME ?? "operator";
try {
  const backend = await temporalBackend();
  const port = await listen(createWebServer(backend, { operator }), Number(process.env.WEB_PORT ?? 4300));
  console.log(`Operator UI on http://localhost:${port} (operator: ${operator}). Ctrl+C to stop.`);
} catch (e) {
  const code = (e as NodeJS.ErrnoException)?.code;
  if (code === "EADDRINUSE") console.error(`Port ${process.env.WEB_PORT ?? 4300} is in use. Stop the other "npm run web", or run with WEB_PORT=4400.`);
  else console.error(explain(e).message);
  process.exit(1);
}
