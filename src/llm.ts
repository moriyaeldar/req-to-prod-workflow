import "dotenv/config";
import { GoogleGenAI } from "@google/genai";
import { AgentOutput, agentOutputJsonSchema } from "./schema.js";

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) throw new Error("GEMINI_API_KEY is missing. Copy .env.example to .env and fill it in.");

export const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite";
const ai = new GoogleGenAI({ apiKey });

export type CallResult = {
  output: AgentOutput;
  valid: boolean; // false = fallback was used
  attempts: number;
  latencyMs: number;
  error?: string;
};

/** Fallback when the model never returns valid output: route to a human. */
function fallback(): AgentOutput {
  return {
    status: "escalate",
    summary: "The model output failed schema validation, so no automatic result is available.",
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
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const contents = lastError
      ? `${userText}\n\nYour previous answer was invalid: ${lastError}\nReturn JSON that matches the schema.`
      : userText;
    try {
      const res = await ai.models.generateContent({
        model: MODEL,
        contents,
        config: {
          systemInstruction: systemPrompt,
          responseMimeType: "application/json",
          responseJsonSchema: agentOutputJsonSchema,
          temperature: 0,
        },
      });
      const parsed = AgentOutput.safeParse(JSON.parse(res.text ?? ""));
      if (parsed.success) {
        return { output: parsed.data, valid: true, attempts: attempt, latencyMs: performance.now() - start };
      }
      lastError = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  return {
    output: fallback(),
    valid: false,
    attempts: maxAttempts,
    latencyMs: performance.now() - start,
    error: lastError,
  };
}
