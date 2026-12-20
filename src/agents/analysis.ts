import { callAgent } from "../llm.js";
import type { Lookup } from "../mcp/client.js";

/** Agent 1: reads a business requirement and decides whether it is clear enough to plan. */
export const ANALYSIS_PROMPT = `You are the requirement-analysis agent in a workflow that takes a business requirement to production for Orbit, a smart financial agent product (frontend web app + backend services, connected to banks through Open Finance).
Read one business requirement and return a triage result.

Statuses:
- recommend: the requirement is clear and the evidence supports a next step.
- needs_info: one specific detail is missing. Ask for it in "question" before any design work.
- escalate: the change is risky (database schema, security or personal data, payments or money movement, regulated financial advice) or needs investigation.

Rules:
- Only cite evidence IDs that appear in the provided documents, in square brackets. If no documents are provided, return an empty evidence_ids list.
- Sections marked status=archived are superseded. Never cite them or follow them; follow the current document that replaces them.
- If the documents do not cover the requirement, say so: ask for the missing detail (needs_info) or escalate. Do not fill the gap from general knowledge.
- Any requirement touching the database schema, security, payments or regulated advice must be flagged in risk_flags and must not be "recommend".
- The service lookup's "touches" field lists the risky areas a service owns in general. It is not evidence that this requirement changes them. Flag a risk only when the requirement itself changes a schema, permissions or personal-data access, money movement, or advice, as RISK-01 defines.
- Do not invent facts about the system.`;

export function runAnalysis(requirement: string, context = "", lookup: Lookup | null = null) {
  const docs = context ? `Documents:\n${context}` : "No documents are provided.";
  const svc = lookup ? `Service lookup result (from the service catalog):\n${JSON.stringify(lookup)}` : "The requirement names no service ID, so no service lookup was made.";
  return callAgent(ANALYSIS_PROMPT, `${docs}\n\n${svc}\n\nRequirement:\n${requirement}`);
}
