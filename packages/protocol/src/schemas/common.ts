import { z } from "zod";
import { MAX_CHAT_FILES } from "#/constants.js";

export const refSchema = z.strictObject({
  type: z.string().min(1).describe("Kind of subject, for example a ticket or a pull request."),
  ref: z.string().min(1).describe("Reference of the subject in its system."),
  title: z.string().optional().describe("Human-readable title."),
  url: z.string().optional().describe("Link to the subject."),
  headRef: z.string().optional().describe("For a pull request: the branch it is opened from."),
  baseRef: z.string().optional().describe("For a pull request: the branch it targets."),
  state: z
    .enum(["open", "closed", "merged"])
    .optional()
    .describe("For a pull request: whether it is open, closed or merged."),
  draft: z.boolean().optional().describe("For a pull request: whether it is a draft."),
  own: z
    .boolean()
    .optional()
    .describe("For a pull request: true when the person the item is offered to opened it."),
});

export const linkSchema = z.strictObject({
  url: z.string().min(1).describe("Absolute URL."),
  title: z.string().optional().describe("Label for the link."),
});

export const journalEntrySchema = z.strictObject({
  at: z.string().describe("ISO-8601 timestamp."),
  author: z.string().describe("Handle of the author."),
  text: z.string(),
});

export const chatFileSchema = z.strictObject({
  id: z.string().min(1).max(200).describe("Id of the file in the chat workspace."),
  name: z.string().min(1).max(500).describe("File name, as the sender named it. Data from them."),
  mimetype: z.string().min(1).max(200),
  size: z.number().int().min(0).describe("Size in bytes."),
  url: z
    .string()
    .min(1)
    .max(2000)
    .describe(
      "Where the chat adapter fetches the bytes from. Only the agent's chat adapter uses it; the office stores it as it is and never fetches it.",
    ),
});

export const chatOriginSchema = z.strictObject({
  channel: z.string().min(1).describe("Chat channel of the request."),
  thread: z.string().min(1).describe("Thread the agent answers in."),
  requester: z.strictObject({
    id: z.string().min(1).describe("Id of the requester in the chat workspace."),
    name: z.string().optional(),
  }),
  direct: z.boolean().describe("The conversation is a direct message with the requester."),
  participant: z
    .boolean()
    .describe(
      "The requester started the thread or replied in it, so the chat already notifies them.",
    ),
  files: z
    .array(chatFileSchema)
    .max(MAX_CHAT_FILES)
    .optional()
    .describe(
      "Files shared in the message that started the chat session. Metadata only: the agent fetches the bytes from chat. Data from the requester.",
    ),
  about: z
    .strictObject({
      id: z.string().min(1),
      title: z.string(),
      on: z
        .string()
        .min(1)
        .optional()
        .describe("The ticket key or pull request the work is on, when it is on one."),
      state: z
        .enum(["running", "finished"])
        .describe("Whether the work is still running or was handed back, done or canceled."),
    })
    .optional()
    .describe(
      "For a chat session started by a reply in the thread of earlier work: that work item. Its ticket, pull request and journal are in the offer's context.",
    ),
});

export const recipientSchema = z.strictObject({
  name: z
    .string()
    .min(1)
    .max(200)
    .describe("Their display name in the team file, else as the chat or the tracker gives it."),
  handles: z
    .array(z.string().min(1).max(200))
    .max(10)
    .describe(
      "The other names they go by: their code host and tracker handles from the team file, and their chat name.",
    ),
});

export const workItemSchema = z.strictObject({
  id: z.string().min(1),
  kind: z
    .string()
    .describe("What the work is, for example a ticket, a review round or a question."),
  title: z.string(),
  priority: z.number().describe("Lower runs first."),
  trigger: z
    .enum(["human", "agent", "automation", "schedule"])
    .describe(
      "Who started the item: for a mention (`asked`), who mentioned. A question, an unblock and an agent's mention are started by another agent: their round starts no new work. A question's or a mention's round, or the PM's sweep of the board, may still open a pull request for a ticket assigned to the agent (`assignedToYou`); an unblock's may not.",
    ),
  parentId: z.string().optional().describe("The item this one was split from, for questions."),
  subject: z.strictObject({ type: z.string(), ref: z.string() }).optional(),
  ticketStatus: z
    .string()
    .optional()
    .describe(
      "Canonical status of the ticket the item is about, as the office knew it when it offered the item, for example backlog or ready. A round on a ticket in backlog starts no new work, except the PM's wakes to start backlog tickets (kinds `capacity` and `reconcile`), which may move it to ready. In a round a trusted human started (their comment or mention), their ask for the work has the agent assign the ticket and move it to ready, for its assignee's own round.",
    ),
  assignedToYou: z
    .literal(true)
    .optional()
    .describe(
      "Set when the ticket the item is about is assigned to the agent the item is for, as the office knew it when it offered the item: the ticket is the agent's to work on, whatever started the round.",
    ),
  origin: chatOriginSchema
    .optional()
    .describe("Where the request came from, for items started by a chat message."),
  recipient: recipientSchema
    .optional()
    .describe(
      "The trusted human the round's hand-back goes to in chat, when the office knows who: the requester of the chat thread the item came from, else of its ticket (the team's fallback requester without one; nobody when `policies.notify_handoff` is off). Not for a round whose hand-back tells no human: a peer's review, a chat session, or a round on no ticket of the requester's. `ost handback` refuses, once, a message that names them.",
    ),
});
