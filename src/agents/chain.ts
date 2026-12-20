import { callAgent } from "../llm.js";
import type { AgentOutput } from "../schema.js";

/** Agents 2 to 5. Agent 1 (analysis) lives in analysis.ts because it also uses the service lookup. */
export const CHAIN = ["analysis", "design", "build", "review", "release"] as const;
export type AgentName = (typeof CHAIN)[number];

const ROLES: Record<Exclude<AgentName, "analysis">, string> = {
  design:
    "You are the design agent. Propose a short technical design for the approved requirement: which service changes, which endpoints, screens or jobs, and why, following the architecture documents and ADRs.",
  build:
    "You are the build agent. Turn the approved design into a pull-request draft: the files or modules to change, the main code changes in a few bullet points, and the tests to add, following the code rules (ENG-01).",
  review:
    "You are the review agent. Check the pull-request draft against the specifications, the code rules (ENG-01) and the engineering policies. Return escalate if it makes a risky change (schema, security or personal data, money movement, regulated advice) that was not approved.",
  release:
    "You are the release agent. Prepare a simulated production release following the deploy policy: staging, smoke tests, feature flag, release day. Summarize the release record. Nothing is deployed for real.",
};

const COMMON = `Statuses: recommend (the step is done and supported by the documents), needs_info (one specific detail is missing: ask it in "question"), escalate (risky or needs an engineer).
Only cite evidence IDs that appear in the provided documents. Sections marked status=archived are superseded: never cite or follow them.
Put your result for this step in "summary" and the next step in "next_action".`;

export function runChainAgent(agent: Exclude<AgentName, "analysis">, requirement: string, history: { agent: string; output: AgentOutput }[], context: string) {
  // The release agent checks the deploy policy's release days, so it needs today's date (set here, not in the workflow).
  const today = new Date();
  const date = agent === "release" ? `\n\nToday is ${today.toLocaleDateString("en-US", { weekday: "long" })}, ${today.toISOString().slice(0, 10)}.` : "";
  const prior = history.map((h) => `${h.agent} (approved by a human): ${h.output.summary} Next: ${h.output.next_action}`).join("\n");
  return callAgent(`${ROLES[agent]}\n\n${COMMON}`, `Documents:\n${context}\n\nRequirement:\n${requirement}\n\nApproved previous steps:\n${prior}${date}`);
}
