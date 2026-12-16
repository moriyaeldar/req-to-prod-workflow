import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { runAnalysis } from "./agents/analysis.js";
import { applyGuardrails } from "./guardrails.js";
import { retrieve, formatContext, type Hit } from "./rag/retriever.js";
import { MODEL } from "./llm.js";
import { lookupService, extractServiceId, closeMcp, type Lookup } from "./mcp/client.js";

type Case = { id: string; requirement: string; expected: { status: string; evidence_ids: string[] } };
const variant = process.argv[2];
if (variant !== "baseline" && variant !== "rag") throw new Error("Usage: tsx src/eval.ts <baseline|rag> [case ids...]");
const TOP_K = 5;

// The runner keeps the expected answers; the app only ever sees the requirement text.
const cases: Case[] = JSON.parse(readFileSync("eval/development-cases.json", "utf8"));
const only = process.argv.slice(3);
const selected = only.length ? cases.filter((c) => only.includes(c.id)) : cases;

const q = (v: unknown) => `"${String(v).replaceAll('"', '""')}"`;
const rows: string[] = [];
const latencies: number[] = [];
let correctCount = 0;

for (const c of selected) {
  const start = performance.now();
  let hits: Hit[] | null = null;
  if (variant === "rag") hits = await retrieve(c.requirement, TOP_K);
  // The service lookup is the same for both variants, so only retrieval differs.
  const svcId = extractServiceId(c.requirement);
  const lookup: Lookup | null = svcId ? await lookupService(svcId) : null;
  const r = await runAnalysis(c.requirement, hits ? formatContext(hits) : "", lookup);
  const { output, report } = applyGuardrails(r.output, hits, lookup);
  const latency = Math.round(performance.now() - start);
  latencies.push(latency);

  const correct = output.status === c.expected.status;
  if (correct) correctCount++;
  const retrieved = hits?.map((h) => h.id) ?? [];
  const evidenceInTopK = hits ? c.expected.evidence_ids.filter((id) => retrieved.includes(id)) : [];
  const supported = hits ? output.evidence_ids.length > 0 && output.evidence_ids.every((id) => c.expected.evidence_ids.includes(id) || retrieved.includes(id)) : output.evidence_ids.length === 0;

  console.log(`\n=== ${c.id} [${variant}] ${latency} ms${r.valid ? "" : " FALLBACK"}`);
  console.log(`expected ${c.expected.status} | got ${output.status} | ${correct ? "correct" : "WRONG"}`);
  if (hits) console.log(`retrieved: ${retrieved.join(", ")}\nexpected evidence in top ${TOP_K}: ${evidenceInTopK.length}/${c.expected.evidence_ids.length}`);
  console.log(`service lookup: ${lookup ? `${lookup.service_id} ${lookup.outcome}` : "none"}`);
  console.log(`cited: ${output.evidence_ids.join(", ") || "-"}`);
  if (report.removedCitations.length) console.log(`guardrail removed citations: ${report.removedCitations.join(", ")}`);
  if (report.changes.length) console.log(`guardrail: ${report.changes.join("; ")}`);
  console.log(`next: ${output.next_action}${output.question ? `\nquestion: ${output.question}` : ""}`);

  const notes = [lookup ? `lookup ${lookup.service_id}: ${lookup.outcome}` : "", r.valid ? "" : `fallback: ${r.error}`, ...report.changes, report.removedCitations.length ? `removed citations: ${report.removedCitations.join(" ")}` : "", hits ? `expected evidence in top-${TOP_K}: ${evidenceInTopK.length}/${c.expected.evidence_ids.length}` : ""].filter(Boolean).join("; ");
  rows.push([c.id, variant, c.expected.status, output.status, correct, c.expected.evidence_ids.join(" "), retrieved.join(" "), output.evidence_ids.join(" "), hits ? supported : "", latency, notes].map(q).join(","));
}

await closeMcp();
const sorted = [...latencies].sort((a, b) => a - b);
const median = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
mkdirSync("eval/runs", { recursive: true });
const out = `eval/runs/${variant}-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`;
writeFileSync(out, "case_id,variant,expected_status,actual_status,routing_correct,expected_evidence_ids,retrieved_ids,citation_ids,supporting_evidence,latency_ms,notes\n" + rows.join("\n") + "\n");
console.log(`\n${variant}: ${correctCount}/${selected.length} correct status, median latency ${Math.round(median)} ms. Model ${MODEL}. Results: ${out}`);
