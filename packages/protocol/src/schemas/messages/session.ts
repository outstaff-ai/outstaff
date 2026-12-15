import { z } from "zod";
import { queuedActSchema } from "#/acts.js";
import { linkSchema, workItemSchema } from "#/schemas/common.js";
import { lessonCheckSchema, offerContextSchema } from "#/schemas/feedback.js";
import { itemId, message, text } from "#/schemas/fields.js";
import { usageWindowSchema } from "#/schemas/team.js";
import { runUsageReportSchema } from "#/schemas/usage.js";
import { agentStartSchema, queuedReportSchema } from "#/schemas/work.js";

export const sessionMessages = [
  message(
    "hello",
    z.strictObject({
      person: z.string().min(1).max(30).describe("Handle of the person this agent runs as."),
      token: z.string().min(1).max(500).describe("The person's agent token."),
      protocolVersion: z.number().int().describe("PROTOCOL_VERSION the agent speaks."),
      agentVersion: z.string().max(100).describe("Version of the agent software."),
      running: z
        .array(itemId)
        .max(50)
        .describe(
          "Ids of the accepted items this agent is still running, empty after a start. The office requeues every other item it has active for the person: an offer the agent never took, or a run it no longer has.",
        ),
      start: agentStartSchema
        .optional()
        .describe(
          "The agent process this connection comes from; every agent sends it. Left out by a connection that is no agent process, such as `ost doctor` checking the token, which the office then counts as no start.",
        ),
    }),
  ),
  message(
    "welcome",
    z.strictObject({
      protocolVersion: z.number().int().describe("PROTOCOL_VERSION the office speaks."),
      heartbeatMs: z.number().int().positive().describe("Send a heartbeat at least this often."),
      team: z
        .record(z.string(), z.unknown())
        .describe(
          "The team config the office loaded, validated and with its defaults filled in. The agent validates it again, renders its working files from it and, when a later welcome brings a different one, renders them again between work items. It holds no secrets: the team file names the secrets adapters need, and each agent reads its own from its secret source.",
        ),
      resume: z
        .array(z.string())
        .describe(
          "Ids of the items named in `hello.running` that the office still has active: the agent carries on with these. A running item missing here was ended by the office while the agent was away.",
        ),
      reports: z
        .array(queuedReportSchema)
        .optional()
        .describe(
          "Reports to a requester that the agent did not post when its item ended, because it was offline. The agent posts each one now, as itself; the office does not send them again.",
        ),
      acts: z
        .array(queuedActSchema)
        .optional()
        .describe(
          "Acts the agent has not answered yet, for example because it was offline when the office decided them. The agent makes each one's changes now, as itself, and answers with `act_result`.",
        ),
    }),
  ),
  message(
    "offer",
    z.strictObject({
      workItem: workItemSchema.describe("The item to work on."),
      context: offerContextSchema.describe("What the agent needs to start."),
      sessionId: z
        .string()
        .min(1)
        .max(200)
        .optional()
        .describe("Runtime session of this item from an earlier round; resume it when present."),
      interrupted: z
        .boolean()
        .optional()
        .describe(
          "True when the item's previous run was cut short by an agent shutdown; the prompt says so.",
        ),
    }),
  ),
  message(
    "accept",
    z.strictObject({
      workItemId: itemId,
      runtime: z
        .string()
        .min(1)
        .max(100)
        .describe("The runtime adapter this agent runs the item on, for example `claude`."),
      level: z
        .string()
        .min(1)
        .max(50)
        .describe(
          "The person's level (`people[].level`) this agent runs the item on, as it read the team file when it started.",
        ),
      model: z
        .string()
        .min(1)
        .max(200)
        .describe(
          "The model the person's level (`people[].level`) maps to in the runtime adapter.",
        ),
    }),
  ),
  message(
    "decline",
    z.strictObject({
      workItemId: itemId,
      reason: text.describe("Why the agent cannot take it now."),
    }),
  ),
  message(
    "heartbeat",
    z.strictObject({ workItemId: itemId.optional().describe("The item being worked on, if any.") }),
  ),
  message("progress", z.strictObject({ workItemId: itemId, text: text })),
  message(
    "session",
    z.strictObject({
      workItemId: itemId,
      sessionId: z.string().min(1).max(200).describe("Id of the runtime session working the item."),
      model: z
        .string()
        .min(1)
        .max(200)
        .optional()
        .describe(
          "The concrete model id the runtime reports it started with, when it reports one (for example the full id behind an alias).",
        ),
    }),
  ),
  message(
    "usage",
    z.strictObject({
      windows: z
        .array(usageWindowSchema)
        .max(20)
        .describe("The runtime's current LLM usage windows; replaces the earlier report."),
    }),
  ),
  message("journal", z.strictObject({ workItemId: itemId, text: text })),
  message(
    "handback",
    z.strictObject({
      workItemId: itemId,
      summary: text.describe("What was done, decisions and open points."),
      message: text
        .optional()
        .describe(
          "The agent's short message for the human the hand-back goes to: what changed since they last looked and what it needs from them. A notice to the human leads with it; without it, with the summary.",
        ),
      links: z.array(linkSchema).describe("Pull requests, documents and tickets touched."),
      status: z
        .enum(["done", "waiting", "blocked", "silent", "interrupted"])
        .describe(
          "Whether the item is finished with a result to review, waits for something, is stuck, finished silently (nothing to hand on: the item is done and its ticket is put back as the round found it), or was cut short by the agent shutting down. An interrupted item goes back to the front of the queue and is offered again with its session.",
        ),
      toReview: z
        .array(z.string().min(1).max(500))
        .max(50)
        .optional()
        .describe(
          "For a done hand-back: what the agent's check found to review or finished, for example a pull request opened or ready for review, a document linked, the ticket closed, or a kind of work that finishes without one. The office takes a done hand-back without it as blocked when it finds nothing to review itself.",
        ),
      afterMerge: z
        .string()
        .min(1)
        .max(2000)
        .optional()
        .describe(
          "For a done hand-back on a ticket: the step the agent takes on the ticket once its pull request merges, for example the next pull request. The office keeps it on the ticket's pull requests whose merge checks have not passed yet; when one of them merges and its checks pass, the ticket stays open and the agent is woken (kind `merged`) to take that step.",
        ),
      lesson: lessonCheckSchema
        .optional()
        .describe(
          "Set when the round had something to learn from (a trusted human commented or reviewed, a teammate reviewed or commented on the agent's pull request, or the agent reviewed a teammate's): whether the hand-back was refused once for a lesson, and what the agent kept.",
        ),
      usage: runUsageReportSchema.optional(),
    }),
  ),
  message(
    "fail",
    z.strictObject({ workItemId: itemId, reason: text, usage: runUsageReportSchema.optional() }),
  ),
] as const;
