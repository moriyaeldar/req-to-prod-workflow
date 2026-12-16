import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { runAnalysis } from "./agents/analysis.js";
import { MODEL } from "./llm.js";

type Case = { id: string; requirement: string; expected: { status: string; evidence_ids: string[] } };

// The runner keeps the expected answers; the agent only ever sees the requirement text.
const cases: Case[] = JSON.parse(readFileSync("eval/development-cases.json", "utf8"));
const only = process.argv.slice(2);
const selected = only.length ? cases.filter((c) => only.includes(c.id)) : cases;

const rows: string[] = [];
for (const c of selected) {
  const r = await runAnalysis(c.requirement);
  const correct = r.output.status === c.expected.status;
  console.log(`\n=== ${c.id} (${Math.round(r.latencyMs)} ms, attempts ${r.attempts}${r.valid ? "" : ", FALLBACK"})`);
  console.log(`expected ${c.expected.status} | got ${r.output.status} | ${correct ? "correct" : "WRONG"}`);
  console.log(JSON.stringify(r.output, null, 2));
  rows.push([c.id, "baseline", c.expected.status, r.output.status, correct, c.expected.evidence_ids.join(" "), "", r.output.evidence_ids.join(" "), "", Math.round(r.latencyMs), r.valid ? "" : `fallback: ${r.error}`].map((v) => `"${String(v).replaceAll('"', '""')}"`).join(","));
}

mkdirSync("eval/runs", { recursive: true });
const out = `eval/runs/baseline-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`;
writeFileSync(out, "case_id,variant,expected_status,actual_status,routing_correct,expected_evidence_ids,retrieved_ids,citation_ids,supporting_evidence,latency_ms,notes\n" + rows.join("\n") + "\n");
console.log(`\nModel: ${MODEL}. Results written to ${out}`);
