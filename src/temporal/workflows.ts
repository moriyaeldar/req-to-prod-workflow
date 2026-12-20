import { proxyActivities, defineSignal, defineQuery, setHandler, condition, workflowInfo, isCancellation } from "@temporalio/workflow";
import type * as activities from "./activities.js";
import type { AgentOutput } from "../schema.js";
import type { StepRecord } from "../step-files.js";
import { followUpDraft, releaseDraft, decide, type Draft } from "../drafts.js";

const { runAgent } = proxyActivities<typeof activities>({ startToCloseTimeout: "3 minutes", retry: { maximumAttempts: 3 } });
// Saving the draft files is for visibility only: a failure is logged and never stops the chain.
const { saveStepFile } = proxyActivities<typeof activities>({ startToCloseTimeout: "10 seconds", retry: { maximumAttempts: 3 } });
// initialInterval of a few seconds so the retry of a failed save is visible in the Temporal UI.
const { saveTicket } = proxyActivities<typeof activities>({ startToCloseTimeout: "30 seconds", retry: { maximumAttempts: 5, initialInterval: "5 seconds" } });

// Duplicated from src/agents/chain.ts on purpose: importing that file would pull the LLM code into the workflow bundle.
export const CHAIN = ["analysis", "design", "build", "review", "release"] as const;
type AgentName = (typeof CHAIN)[number];

/**
 * approve / edit / reject: the normal decisions.
 * override: only for an escalation. The operator takes responsibility and the chain continues (logged).
 */
export type Decision = { stepId: string; decision: "approve" | "edit" | "reject" | "override"; editedSummary?: string; editedNextAction?: string; by: string; note?: string };
export type Pending = { stepId: string; agent: AgentName; kind: "approval" | "answer" | "escalation"; output: AgentOutput; draft?: Draft; guardrails: string[]; fallback: boolean };
export type State = {
  phase: "running" | "waiting" | "released" | "escalated" | "rejected" | "stopped";
  pending: Pending | null;
  serviceId: string | null;
  approved: { agent: string; output: AgentOutput; decision: string; by: string }[];
  log: string[];
};

export const decideSignal = defineSignal<[Decision]>("decide");
export const answerSignal = defineSignal<[{ stepId: string; text: string }]>("answer");
export const stateQuery = defineQuery<State>("state");

const MAX_QUESTIONS_PER_AGENT = 3;

/** Requirement -> 5 agents -> simulated release. A human decides after every agent. */
export async function requirementToProduction(requirement: string): Promise<State> {
  const runKey = workflowInfo().workflowId;
  const state: State = { phase: "running", pending: null, serviceId: null, approved: [], log: [] };
  let decision: Decision | null = null;
  let answer: { stepId: string; text: string } | null = null;
  let step = 0;

  setHandler(stateQuery, () => state);
  // Only a decision for the step that is waiting counts; stale or repeated signals are ignored.
  setHandler(decideSignal, (d) => {
    const p = state.pending;
    const allowed = p && d.stepId === p.stepId && !decision && (d.decision === "reject" || (p.kind !== "answer" && (d.decision !== "override" || p.kind === "escalation")));
    if (allowed) {
      decision = d;
      state.pending = null;
      state.phase = "running";
    } else state.log.push(`ignored ${d.decision} for ${d.stepId}`);
  });
  setHandler(answerSignal, (a) => {
    if (state.pending?.kind === "answer" && a.stepId === state.pending.stepId && !answer) {
      answer = a;
      state.pending = null;
      state.phase = "running";
    }
  });

  /** Writes the step's draft to output/<workflowId>/ (an activity, so the workflow stays deterministic). */
  const saveFile = async (p: Pending, outcome: string, output: AgentOutput = p.output) => {
    const rec: StepRecord = { workflowId: runKey, requirement, stepId: p.stepId, agent: p.agent, kind: p.kind, output, draft: p.draft, guardrails: p.guardrails, fallback: p.fallback, outcome };
    try {
      await saveStepFile(rec);
    } catch (e) {
      if (isCancellation(e)) throw e;
      state.log.push(`${p.agent}: could not save the draft file (${e instanceof Error ? e.message : String(e)})`);
    }
  };
  const outcomeOf = (d: Decision) => `${{ approve: "approved", edit: "edited and approved", reject: "rejected", override: "escalation overridden" }[d.decision]} by ${d.by}${d.note ? ` (${d.note})` : ""}`;

  const rejected = (agent: string, d: Decision) => {
    state.phase = "rejected";
    state.log.push(`${agent}: rejected by ${d.by}${d.note ? ` (${d.note})` : ""}; nothing saved`);
    return state;
  };

  let context = requirement;
  for (const agent of CHAIN) {
    let questions = 0;
    for (;;) {
      let result: Awaited<ReturnType<typeof runAgent>>;
      try {
        result = await runAgent(agent, context, state.approved.map(({ agent, output }) => ({ agent, output })));
      } catch (e) {
        if (isCancellation(e)) throw e; // a cancelled workflow stays cancelled
        // A failed agent step stops this run cleanly instead of failing the workflow; nothing is saved.
        state.phase = "stopped";
        state.log.push(`${agent}: failed (${e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : String(e)}); nothing saved`);
        return state;
      }
      if (result.serviceId) state.serviceId = result.serviceId;
      const stepId = `${agent}-${++step}`;
      state.log.push(`${agent}: ${result.output.status}${result.valid ? "" : " (model fallback)"}${result.guardrails.length ? ` (guardrails: ${result.guardrails.join("; ")})` : ""}`);
      let output = result.output;

      if (output.status === "needs_info") {
        if (++questions > MAX_QUESTIONS_PER_AGENT) {
          state.log.push(`${agent}: question limit reached, escalating`);
          output = { ...output, status: "escalate", next_action: "Too many open questions; a human takes over." };
        } else {
          // Pause until the requester answers (or the operator rejects), then rerun the same agent with the answer.
          state.phase = "waiting";
          const asked: Pending = { stepId, agent, kind: "answer", output, guardrails: result.guardrails, fallback: !result.valid };
          state.pending = asked;
          answer = null;
          decision = null;
          await saveFile(asked, "waiting for the requester's answer");
          await condition(() => answer !== null || decision !== null);
          state.pending = null;
          state.phase = "running";
          if (decision) {
            await saveFile(asked, outcomeOf(decision));
            return rejected(agent, decision);
          }
          await saveFile(asked, `answered: ${answer!.text}`);
          context = `${context}\nRequester's answer to "${output.question}": ${answer!.text}`;
          state.log.push(`${agent}: requester answered`);
          continue;
        }
      }

      const escalation = output.status === "escalate";
      const isRelease = agent === "release" && !escalation;
      const draft = escalation
        ? followUpDraft(runKey, stepId, agent, requirement, output, state.serviceId)
        : isRelease
          ? releaseDraft(runKey, requirement, output, [...new Set([...state.approved.flatMap((a) => a.output.evidence_ids), ...output.evidence_ids])], state.serviceId)
          : undefined;
      state.phase = "waiting";
      const shown: Pending = { stepId, agent, kind: escalation ? "escalation" : "approval", output, draft, guardrails: result.guardrails, fallback: !result.valid };
      state.pending = shown;
      decision = null;
      await saveFile(shown, "waiting for a decision");
      await condition(() => decision !== null);
      const d: Decision = decision!;
      state.pending = null;
      state.phase = "running";

      const edited: AgentOutput = d.decision === "edit" ? { ...output, summary: d.editedSummary ?? output.summary, next_action: d.editedNextAction ?? output.next_action } : output;
      await saveFile(shown, outcomeOf(d), edited);
      if (d.decision === "reject") return rejected(agent, d);

      if (escalation && d.decision !== "override") {
        // Approving an escalation saves a follow-up ticket and stops the chain for an engineer.
        const record = decide(draft!, d.decision, { summary: edited.summary })!;
        const r = await saveTicket({ ...record, approved_by: d.by });
        state.log.push(`${agent}: escalation approved by ${d.by}, follow-up ${record.draft_id} saved (created=${r.created}, ${r.total} ticket(s) in ${r.trackerDir})`);
        state.phase = "escalated";
        return state;
      }
      if (d.decision === "override") state.log.push(`${agent}: escalation overridden by ${d.by}${d.note ? ` (${d.note})` : ""}; chain continues`);
      state.approved.push({ agent, output: edited, decision: d.decision, by: d.by });
      if (d.decision !== "override") state.log.push(`${agent}: ${d.decision === "edit" ? "edited and approved" : "approved"} by ${d.by}`);

      if (agent === "release") {
        // After an overridden escalation the shown draft was a follow-up, so build the release record here.
        const base = isRelease && draft ? draft : releaseDraft(runKey, requirement, edited, [...new Set(state.approved.flatMap((a) => a.output.evidence_ids))], state.serviceId);
        const record = decide(base, "edit", { summary: edited.summary, reason: edited.next_action })!;
        const approvers = [...new Set(state.approved.map((a) => a.by))].join(", ");
        const r = await saveTicket({ ...record, approved_by: approvers });
        state.log.push(`release record ${record.draft_id} saved (created=${r.created}, ${r.total} ticket(s) in ${r.trackerDir})`);
        state.phase = "released";
        return state;
      }
      break;
    }
  }
  return state;
}
