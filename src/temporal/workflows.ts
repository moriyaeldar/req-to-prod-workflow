import { proxyActivities, defineSignal, defineQuery, setHandler, condition, workflowInfo } from "@temporalio/workflow";
import type * as activities from "./activities.js";
import type { AgentOutput } from "../schema.js";

const { runAgent } = proxyActivities<typeof activities>({ startToCloseTimeout: "2 minutes", retry: { maximumAttempts: 3 } });
const { saveTicket } = proxyActivities<typeof activities>({ startToCloseTimeout: "30 seconds", retry: { maximumAttempts: 5, initialInterval: "1 second" } });

export const CHAIN = ["analysis", "design", "build", "review", "release"] as const;
type AgentName = (typeof CHAIN)[number];

export type Decision = { stepId: string; decision: "approve" | "edit" | "reject"; editedSummary?: string; editedNextAction?: string; by: string; note?: string };
export type Pending = { stepId: string; agent: AgentName; kind: "approval" | "answer" | "escalation"; output: AgentOutput; draftId?: string };
export type State = {
  phase: "running" | "waiting" | "released" | "escalated" | "rejected" | "stopped";
  pending: Pending | null;
  approved: { agent: string; output: AgentOutput; decision: string; by: string }[];
  log: string[];
};

export const decideSignal = defineSignal<[Decision]>("decide");
export const answerSignal = defineSignal<[{ stepId: string; text: string }]>("answer");
export const stateQuery = defineQuery<State>("state");

const MAX_QUESTIONS_PER_AGENT = 3;

const draftIdFor = (step: string) => {
  // Deterministic, stable ID per workflow run and step (no randomness inside a workflow).
  let h = 0;
  for (const ch of `${workflowInfo().workflowId}|${step}`) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `DRAFT-${workflowInfo().workflowId}-${step}-${h.toString(16)}`;
};

/** Requirement -> 5 agents -> simulated release. A human decides after every agent. */
export async function requirementToProduction(requirement: string): Promise<State> {
  const state: State = { phase: "running", pending: null, approved: [], log: [] };
  let decision: Decision | null = null;
  let answer: { stepId: string; text: string } | null = null;
  let serviceId: string | null = null;

  setHandler(stateQuery, () => state);
  // Only a decision for the step that is waiting counts; stale or repeated signals are ignored.
  setHandler(decideSignal, (d) => {
    if (state.pending && d.stepId === state.pending.stepId && !decision) decision = d;
    else state.log.push(`ignored decision for ${d.stepId}`);
  });
  setHandler(answerSignal, (a) => {
    if (state.pending?.kind === "answer" && a.stepId === state.pending.stepId && !answer) answer = a;
  });

  let context = requirement;
  for (const agent of CHAIN) {
    let questions = 0;
    for (;;) {
      const step = await runAgent(agent, context, state.approved.map(({ agent, output }) => ({ agent, output })));
      if (step.serviceId) serviceId = step.serviceId;
      state.log.push(`${agent}: ${step.output.status}${step.guardrails.length ? ` (guardrails: ${step.guardrails.join("; ")})` : ""}`);
      const stepId = `${agent}-${state.log.length}`;

      if (step.output.status === "needs_info") {
        if (++questions > MAX_QUESTIONS_PER_AGENT) {
          state.log.push(`${agent}: question limit reached, escalating`);
          step.output = { ...step.output, status: "escalate", next_action: "Too many open questions; a human takes over." };
        } else {
          // Pause until the requester answers, then rerun the same agent with the answer.
          state.phase = "waiting";
          state.pending = { stepId, agent, kind: "answer", output: step.output };
          answer = null;
          await condition(() => answer !== null);
          context = `${context}\nRequester's answer to "${step.output.question}": ${answer!.text}`;
          state.pending = null;
          state.phase = "running";
          continue;
        }
      }

      const escalation = step.output.status === "escalate";
      const draftId = draftIdFor(stepId);
      state.phase = "waiting";
      state.pending = { stepId, agent, kind: escalation ? "escalation" : "approval", output: step.output, draftId };
      decision = null;
      await condition(() => decision !== null);
      const d = decision!;
      state.pending = null;

      if (d.decision === "reject") {
        state.phase = "rejected";
        state.log.push(`${agent}: rejected by ${d.by}${d.note ? ` (${d.note})` : ""}`);
        return state;
      }
      const output: AgentOutput =
        d.decision === "edit" ? { ...step.output, summary: d.editedSummary ?? step.output.summary, next_action: d.editedNextAction ?? step.output.next_action } : step.output;

      if (escalation) {
        // Approving an escalation saves a follow-up ticket and stops the chain for an engineer.
        const r = await saveTicket({ draft_id: draftId, kind: "follow_up", title: `Review needed (${agent}): ${requirement.slice(0, 60)}`, summary: output.summary, reason: output.next_action, evidence_ids: output.evidence_ids, service_id: serviceId, approved_by: d.by });
        state.log.push(`${agent}: escalation approved by ${d.by}, follow-up saved (created=${r.created}, tracker total ${r.total})`);
        state.phase = "escalated";
        return state;
      }
      state.approved.push({ agent, output, decision: d.decision, by: d.by });
      state.log.push(`${agent}: ${d.decision === "edit" ? "edited and approved" : "approved"} by ${d.by}`);
      break;
    }
  }

  const last = state.approved.at(-1)!.output;
  const r = await saveTicket({ draft_id: draftIdFor("release"), kind: "release", title: `Release (simulated): ${requirement.slice(0, 60)}`, summary: last.summary, reason: last.next_action, evidence_ids: [...new Set(state.approved.flatMap((a) => a.output.evidence_ids))], service_id: serviceId, approved_by: state.approved.at(-1)!.by });
  state.log.push(`release record saved (created=${r.created}, tracker total ${r.total})`);
  state.phase = "released";
  return state;
}
