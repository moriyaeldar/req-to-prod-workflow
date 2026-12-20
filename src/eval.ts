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
const usesRetrieval = variant === "rag";

// The runner keeps the expected answers; the app only ever sees the requirement text.
const cases: Case[] = JSON.parse(readFileSync("eval/development-cases.json", "utf8"));
const only = process.argv.slice(3);
const selected = only.length ? cases.filter((c) => only.includes(c.id)) : cases;

const q = (v: unknown) => `"${String(v).replaceAll('"', '""')}"`;
const rows: string[] = [];
const latencies: number[] = [];
let correctCount = 0;
let supportedCount = 0;
let recallHit = 0;
let recallTotal = 0;

for (const c of selected) {
  const start = performance.now();
  let hits: Hit[] | null = null;
  if (variant === "rag") hits = await retrieve(c.requirement, TOP_K);
  // The service lookup is the same for both variants, so only retrieval differs.
  const svcId = extractServiceId(c.requirement);
  const lookup: Lookup | null = svcId ? await lookupService(svcId) : null;
  const r = await runAnalysis(c.requirement, hits ? formatContext(hits) : "", lookup);
  const { output, report } = applyGuardrails(r.output, hits, lookup, c.requirement);
  const latency = Math.round(performance.now() - start);
  latencies.push(latency);

  const correct = output.status === c.expected.status;
  if (correct) correctCount++;
  const retrieved = hits?.map((h) => h.id) ?? [];
  const evidenceInTopK = hits ? c.expected.evidence_ids.filter((id) => retrieved.includes(id)) : [];
  // Supported = the model's own citations (before the guardrails removed any) were all in its inputs,
  // and at least one of them is an expected evidence section. The baseline gets no documents, so it is never supported.
  const rawCited = [...new Set(r.output.evidence_ids)];
  const supported = rawCited.length > 0 && rawCited.every((id) => retrieved.includes(id)) && rawCited.some((id) => c.expected.evidence_ids.includes(id));
  if (supported) supportedCount++;
  if (hits) { recallHit += evidenceInTopK.length; recallTotal += c.expected.evidence_ids.length; }

  console.log(`\n=== ${c.id} [${variant}] ${latency} ms${r.valid ? "" : " FALLBACK"}`);
  console.log(`expected ${c.expected.status} | got ${output.status} | ${correct ? "correct" : "WRONG"}`);
  if (hits) console.log(`retrieved: ${retrieved.join(", ")}\nexpected evidence in top ${TOP_K}: ${evidenceInTopK.length}/${c.expected.evidence_ids.length}`);
  console.log(`service lookup: ${lookup ? `${lookup.service_id} ${lookup.outcome}` : "none"}`);
  console.log(`cited: ${output.evidence_ids.join(", ") || "-"}`);
  if (report.removedCitations.length) console.log(`guardrail removed citations: ${report.removedCitations.join(", ")}`);
  if (report.changes.length) console.log(`guardrail: ${report.changes.join("; ")}`);
  console.log(`next: ${output.next_action}${output.question ? `\nquestion: ${output.question}` : ""}`);

  const notes = [lookup ? `lookup ${lookup.service_id}: ${lookup.outcome}` : "", r.valid ? "" : `fallback: ${r.error}`, ...report.changes, report.removedCitations.length ? `removed citations: ${report.removedCitations.join(" ")}` : "", hits ? `expected evidence in top-${TOP_K}: ${evidenceInTopK.length}/${c.expected.evidence_ids.length}` : ""].filter(Boolean).join("; ");
  rows.push([c.id, variant, c.expected.status, output.status, correct, c.expected.evidence_ids.join(" "), retrieved.join(" "), output.evidence_ids.join(" "), supported, report.removedCitations.length, latency, r.apiRetries, notes].map(q).join(","));
}

await closeMcp();
const sorted = [...latencies].sort((a, b) => a - b);
const median = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
mkdirSync("eval/runs", { recursive: true });
const out = `eval/runs/${variant}-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`;
writeFileSync(out, "case_id,variant,expected_status,actual_status,routing_correct,expected_evidence_ids,retrieved_ids,citation_ids,supporting_evidence,removed_citations,latency_ms,api_retries,notes\n" + rows.join("\n") + "\n");
const summary = [
  `# ${variant} run, ${new Date().toISOString()}`,
  ``,
  `- Model: ${MODEL}`,
  `- Cases: ${selected.map((c) => c.id).join(", ")}`,
  `- Correct status: ${correctCount}/${selected.length}`,
  `- Claims supported by the inputs: ${supportedCount}/${selected.length}`,
  usesRetrieval ? `- Expected evidence retrieved in top ${TOP_K}: ${recallHit}/${recallTotal}` : `- Retrieval: none (baseline)`,
  `- Median latency: ${Math.round(median)} ms (includes retries of transient API errors; see api_retries)`,
  ``,
].join("\n");
writeFileSync(out.replace(/\.csv$/, "-summary.md"), summary);
console.log(`\n${summary}\nResults: ${out}`);
