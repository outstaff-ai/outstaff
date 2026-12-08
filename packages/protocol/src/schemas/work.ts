import { z } from "zod";
import { itemId, reportWhere } from "./fields.js";

export const workSummarySchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  kind: z
    .string()
    .optional()
    .describe("What the item is, for example assigned or review_feedback."),
  ticketKey: z.string().optional(),
  ticketTitle: z.string().optional(),
  pr: z.string().optional().describe("The office's key of the pull request the item is about."),
  prNumber: z.number().int().optional(),
  prTitle: z.string().optional(),
  prUrl: z.string().optional(),
  current: z.boolean().optional().describe("True for the item the caller asked about."),
  since: z
    .string()
    .optional()
    .describe("For a waiting or blocked item: when it took that status (ISO-8601)."),
  why: z
    .string()
    .optional()
    .describe(
      "Why the item waits, as the office recorded it, in one line: for a blocked item why it is blocked (for example that its runs were lost), for a waiting one what it waits for as its last round said, for a queued one held back before it is offered again when it is retried.",
    ),
});

/** How the agent's process started, sent with every `hello` of that process. */
export const agentStartSchema = z
  .strictObject({
    at: z.string().describe("When this agent process started (ISO-8601)."),
    deployment: z
      .string()
      .min(1)
      .max(100)
      .describe(
        "Names the container the agent runs in as it was deployed: it changes when the container is redeployed (another container, image, memory limit or environment) and stays the same when the same container restarts.",
      ),
    lastExit: z
      .strictObject({
        at: z
          .string()
          .describe("When the previous process of this agent was last seen alive (ISO-8601)."),
        reason: z
          .string()
          .min(1)
          .max(300)
          .describe("How it ended, as far as the agent can tell, for example `out of memory`."),
        oom: z.boolean().describe("Whether it most likely ran out of memory."),
      })
      .optional()
      .describe(
        "Set when the previous process of this agent ended without shutting down (killed, crashed or out of memory), so the runs it had were lost.",
      ),
  })
  .describe(
    "The agent process this connection comes from. The office counts a restart once per process, retries work blocked for lost runs when the deployment changed, and gives the last exit as the reason a run was lost.",
  );

/** The state of one work item as its asker may see it. Items of someone else are only `not_yours`. */
export const workStateSchema = z.strictObject({
  workItemId: itemId,
  state: z
    .enum(["queued", "active", "waiting", "blocked", "done", "canceled", "not_yours", "unknown"])
    .describe(
      "The item's status. `not_yours` when it belongs to someone else, whatever its status; `unknown` when the office has no such item.",
    ),
  updatedAt: z
    .string()
    .optional()
    .describe(
      "When the item last changed (ISO-8601): its status, its place in the queue or a run starting. Only for the asker's own items.",
    ),
});

/** What the office did with work a chat session filed: a ticket or a request, and where the work stands. */
export const filedSchema = z.strictObject({
  url: z.string().optional().describe("Link to the ticket."),
  item: workSummarySchema.describe("The work item that carries the filed work."),
  work: z
    .array(workSummarySchema)
    .describe(
      "The person's other open items in the order they ran before this one, which is placed next: the running work it follows, and the queued work it is ahead of, which the requester may move it after. Empty when the person is idle or the work joined existing work.",
    ),
});

/** A report the agent was not online to post, handed to it when it connects. */
export const queuedReportSchema = z.strictObject({
  id: z
    .string()
    .min(1)
    .max(300)
    .describe(
      "Id of this report. The office sends it again until the agent confirms with `report_posted`, so the agent skips an id it posted already.",
    ),
  workItemId: itemId,
  kind: z.enum(["result", "blocked"]).describe("How the item ended."),
  text: z.string().describe("What the agent handed back: the summary to report."),
  ...reportWhere,
});
