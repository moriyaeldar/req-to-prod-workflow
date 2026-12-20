import "dotenv/config";
import { GoogleGenAI } from "@google/genai";
import { AgentOutput, agentOutputJsonSchema } from "./schema.js";

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) throw new Error("GEMINI_API_KEY is missing. Copy .env.example to .env and fill it in.");

export const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite";
// A hung request must not hang an eval run or an activity: 60 s per request.
const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: 60_000 } });

export type CallResult = {
  output: AgentOutput;
  valid: boolean; // false = fallback was used
  attempts: number;
  latencyMs: number;
  apiRetries: number; // transient API errors retried with backoff (they add to latency)
  error?: string;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const isTransient = (msg: string) =>
  /\b(429|500|502|503|504)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|DEADLINE_EXCEEDED|fetch failed|ECONNRESET|ETIMEDOUT|timed? ?out|aborted/i.test(msg);

/** Transient API errors (overload, rate limit, network) are retried with backoff, separately from invalid output. */
async function generateWithBackoff(params: Parameters<typeof ai.models.generateContent>[0], counter: { retries: number }, tries = 4) {
  for (let i = 0; ; i++) {
    try {
      return await ai.models.generateContent(params);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!isTransient(msg) || i >= tries - 1) throw new ApiError(msg);
      counter.retries++;
      await sleep(1000 * 2 ** i);
    }
  }
}

class ApiError extends Error {}

/** Fallback when the model never returns a valid result: route to a human. The summary says why. */
function fallback(kind: "invalid_output" | "api_error"): AgentOutput {
  return {
    status: "escalate",
    summary:
      kind === "invalid_output"
        ? "The model output failed schema validation, so no automatic result is available."
        : "The model API could not be reached, so no automatic result is available.",
    evidence_ids: [],
    next_action: "A human reviews the requirement manually.",
    question: null,
    risk_flags: [],
  };
}

/**
 * Calls the model with a JSON response schema, parses and validates the result.
 * Invalid output gets one retry with the validation error fed back; then the fallback.
 */
export async function callAgent(systemPrompt: string, userText: string, maxAttempts = 2): Promise<CallResult> {
  const start = performance.now();
  let lastError = "";
  let feedback = ""; // only invalid output is fed back to the model, never an API error
  let lastKind: "invalid_output" | "api_error" = "invalid_output";
  const counter = { retries: 0 };
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const contents = feedback
      ? `${userText}\n\nYour previous answer was invalid: ${feedback}\nReturn JSON that matches the schema.`
      : userText;
    try {
      const res = await generateWithBackoff({
        model: MODEL,
        contents,
        config: {
          systemInstruction: systemPrompt,
          responseMimeType: "application/json",
          responseJsonSchema: agentOutputJsonSchema,
          temperature: 0,
        },
      }, counter);
      const parsed = AgentOutput.safeParse(JSON.parse(res.text ?? ""));
      if (parsed.success) {
        return { output: parsed.data, valid: true, attempts: attempt, latencyMs: performance.now() - start, apiRetries: counter.retries };
      }
      lastKind = "invalid_output";
      lastError = feedback = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    } catch (e) {
      lastKind = e instanceof ApiError ? "api_error" : "invalid_output";
      lastError = e instanceof Error ? e.message : String(e);
      if (lastKind === "invalid_output") feedback = lastError; // e.g. JSON.parse failed
      // A permanent API error (bad key, no permission) will not get better on a second attempt.
      if (lastKind === "api_error" && !isTransient(lastError)) break;
    }
  }
  return {
    output: fallback(lastKind),
    valid: false,
    attempts: maxAttempts,
    latencyMs: performance.now() - start,
    apiRetries: counter.retries,
    error: lastError,
  };
}
