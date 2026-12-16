import "dotenv/config";
import { NativeConnection, Worker } from "@temporalio/worker";
import * as activities from "./activities.js";

export const TASK_QUEUE = "req-to-prod";
const connection = await NativeConnection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "localhost:7233" });
const worker = await Worker.create({
  connection,
  taskQueue: TASK_QUEUE,
  workflowsPath: new URL("./workflows.ts", import.meta.url).pathname,
  activities,
});
console.log(`Worker running on task queue ${TASK_QUEUE}. Ctrl+C to stop.`);
await worker.run();
