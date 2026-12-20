import "dotenv/config";
import { fileURLToPath } from "node:url";
import { NativeConnection, Worker } from "@temporalio/worker";
import * as activities from "./activities.js";
import { TASK_QUEUE } from "./shared.js";
import { trackerDir } from "../tracker.js";

const connection = await NativeConnection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "localhost:7233" });
const worker = await Worker.create({
  connection,
  taskQueue: TASK_QUEUE,
  // fileURLToPath, not URL.pathname: pathname breaks on paths with spaces and on Windows.
  workflowsPath: fileURLToPath(new URL("./workflows.ts", import.meta.url)),
  activities,
});
console.log(`Worker running on task queue ${TASK_QUEUE}, tracker ${trackerDir()}. Ctrl+C to stop.`);
await worker.run();
