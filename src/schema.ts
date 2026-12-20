import { z } from "zod";

/** The three routing statuses, shared by every agent in the chain. */
export const Status = z.enum(["recommend", "needs_info", "escalate"]);
export type Status = z.infer<typeof Status>;

/** What every agent returns. Validated in code before anything else happens. */
export const AgentOutput = z
  .object({
    status: Status,
    summary: z.string().min(1).describe("One or two sentences on what the requirement asks for."),
    evidence_ids: z
      .array(z.string())
      .describe("Knowledge-base section IDs (e.g. DEP-01#rollback) that support the result. Empty when none were given."),
    next_action: z.string().min(1).describe("The concrete next step, or what the human should do."),
    question: z
      .string()
      .nullable()
      .describe("For needs_info: the one specific question for the requester. Otherwise null."),
    risk_flags: z
      .array(z.enum(["db", "security", "payments", "regulated_advice"]))
      .describe("Risky areas this requirement touches."),
  })
  .superRefine((o, ctx) => {
    if (o.status === "needs_info" && !o.question) {
      ctx.addIssue({ code: "custom", path: ["question"], message: "needs_info requires a question" });
    }
  });
export type AgentOutput = z.infer<typeof AgentOutput>;

/** JSON Schema handed to the model as its response schema. */
export const agentOutputJsonSchema = z.toJSONSchema(AgentOutput, { target: "draft-7" });
