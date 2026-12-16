import type { Logger } from "@outstaff/core";
import type { Filed } from "@outstaff/protocol";
import type { FiledWhat, Filing } from "./chat.types.js";
import type { Offer } from "#/office-client/index.js";
import type { AgentEnv, DeclaredHandBack, HandBackWords, Round } from "#/verbs/types.js";
import type { Attachment } from "./types.js";
import { saveTicketFiles } from "./attachments.js";
import { safeId } from "#/repos/workspaces.js";
import { join } from "node:path";
import type { WorkLoopOptions, ItemEnv } from "./loop.types.js";
import { reason } from "./reason.js";
import { producedTracker } from "./item-produced.js";
import { createLessons } from "#/notes/lesson.js";
import { createTicketCheck } from "./still-blocked.js";
import { allChecks, createStackCheck } from "./stack-check.js";
import { createRecipientCheck } from "./recipient-check.js";
import type { Lessons } from "#/notes/types.js";
import type { NotesReport, OfficeClient } from "#/verbs/office.types.js";

/** The files of the chat message the item came from, saved under `dir`; none when it has none or there is no chat. */
async function chatAttachments(
  opts: WorkLoopOptions,
  offer: Offer,
  dir: string,
  log: Logger,
): Promise<Attachment[]> {
  if (!offer.workItem.origin?.files?.length || !opts.chat) {
    return [];
  }

  return opts.chat.attachments(offer, dir).catch((err) => {
    log.warn("could not read the files of a chat message", {
      workItemId: offer.workItem.id,
      error: reason(err),
    });

    return [];
  });
}

/** The files attached to the tickets the item concerns, saved under `dir`. */
async function ticketAttachments(
  opts: WorkLoopOptions,
  offer: Offer,
  dir: string,
  log: Logger,
): Promise<Record<string, Attachment[]>> {
  const ticketKeys = offer.context.subjects.filter((s) => s.type === "ticket").map((s) => s.ref);
  if (!ticketKeys.length) {
    return {};
  }

  return saveTicketFiles(opts.env.tracker, ticketKeys, dir, log);
}

/**
 * Files people shared with the request or attached to its tickets: data, downloaded into the item's scratch
 * directory (deleted with it) so the model can read them.
 */
export async function itemFiles(
  opts: WorkLoopOptions,
  offer: Offer,
  log: Logger,
): Promise<{ attachments: Attachment[]; ticketFiles: Record<string, Attachment[]> }> {
  if (!opts.env.layout) {
    return { attachments: [], ticketFiles: {} };
  }

  const scratch = join(opts.env.layout.scratchDir, safeId(offer.workItem.id));
  const attachments = await chatAttachments(opts, offer, join(scratch, "files"), log);
  const ticketFiles = await ticketAttachments(opts, offer, join(scratch, "tickets"), log);

  return { attachments, ticketFiles };
}

/**
 * What the verbs know of the item's round: its kind, who started it, the status of its ticket, and whether the ticket
 * is assigned to the agent. An item from chat (a chat session, or work one attached or filed) is a trusted human's
 * direct request, so the status of its ticket does not limit it and is left out.
 */
const roundOf = ({
  workItem: { kind, trigger, ticketStatus, assignedToYou, origin },
}: Offer): Round => ({
  kind,
  trigger,
  ...(ticketStatus && !origin ? { ticketStatus } : {}),
  ...(assignedToYou ? { assignedToYou } : {}),
});

/** The `ost note` changes that answer the lesson check. */
const NOTE_CHANGES = new Set(["added", "updated", "removed"]);

/** The office's `notes_changed`, which also tells the round's lesson check that a note changed. */
const answersLessons =
  (office: OfficeClient, lessons: Lessons) =>
  async (report: NotesReport): Promise<void> => {
    if (NOTE_CHANGES.has(report.change)) {
      lessons.noted();
    }

    await office.notesChanged(report);
  };

/**
 * The verbs' environment for one item. It notes the tickets the agent moves, whether it asked a question that is
 * still open, and whether a chat session filed its request as work.
 */
export function itemEnv(
  opts: WorkLoopOptions,
  offer: Offer,
  {
    attachments,
    ticketFiles,
  }: { attachments: Attachment[]; ticketFiles: Record<string, Attachment[]> },
  log: Logger,
): ItemEnv {
  const id = offer.workItem.id;
  // A chat session that filed its request as work tells the requester in the thread, once for everything it filed,
  // when the session ends. The work reports its own result.
  const filings: Filing[] = [];
  let acknowledged = 0;
  const filed = async (workItemId: string, what: FiledWhat, f: Filed) => {
    if (workItemId === id && offer.workItem.origin) {
      filings.push({ what, filed: f });
    }
  };

  const acknowledge = async () => {
    const pending = filings.slice(acknowledged);
    acknowledged = filings.length;
    if (pending.length) {
      await opts.chat?.acknowledge(offer, pending).catch((err) => {
        log.warn("could not acknowledge in chat", { workItemId: id, error: reason(err) });
      });
    }
  };

  // The ask verb reports a question that is still open; the item then waits for the answer instead of being done (a
  // chat session does not wait: `handBackStatus`).
  let asked = false;
  // The last status the agent moved each ticket to in this run; a ticket it left blocked is handed back as blocked.
  const moved = new Map<string, string>();
  const baseTracker = opts.env.tracker;
  const tracker = baseTracker
    ? Object.create(baseTracker, {
        transition: {
          value: async (...args: Parameters<typeof baseTracker.transition>) => {
            const issue = await baseTracker.transition(...args);
            moved.delete(args[0]);
            moved.set(args[0], args[1]);
            return issue;
          },
        },
      })
    : undefined;

  // What the agent made this run, through its verbs: a done hand-back needs a result to review.
  const made = producedTracker();
  const vcs = opts.env.vcs ? { vcs: made.vcs(opts.env.vcs) } : {};
  // The hand-back the agent states with `ost handback`; the last one counts.
  let declared: ({ status: DeclaredHandBack } & HandBackWords) | undefined;
  // A note changed through the office's `notes_changed` report answers the lesson check.
  const lessons = createLessons(offer.workItem.kind, offer.context.feedback);
  const handBack = {
    handBack: {
      kind: offer.workItem.kind,
      declare: (status: DeclaredHandBack, words: HandBackWords) =>
        (declared = { status, ...words }),
      lessons,
      // The agent's own moves count (a ticket it blocked is handed back as blocked), so it reads the base tracker.
      ticket: allChecks(
        createTicketCheck(offer, baseTracker, moved, log),
        createStackCheck(offer, baseTracker, opts.env.office, log),
      ),
      recipient: createRecipientCheck(offer.workItem.recipient, id, log),
    },
    round: roundOf(offer),
  };

  const base = opts.env.office;
  const files = {
    ...(attachments.length ? { attachments } : {}),
    ...(Object.keys(ticketFiles).length ? { ticketFiles } : {}),
  };

  const env: AgentEnv = base
    ? {
        ...opts.env,
        ...files,
        ...vcs,
        ...handBack,
        ...(tracker ? { tracker } : {}),
        office: {
          ...base,
          docLink: made.docLink(base),
          notesChanged: answersLessons(base, lessons),
          async ask(q) {
            const r = await base.ask(q);
            asked ||= r.status === "pending";
            return r;
          },
          async linkTicket(workItemId, ticket, request, say) {
            const r = await base.linkTicket(workItemId, ticket, request);
            await filed(workItemId, { key: ticket, title: ticket, ...(say ? { say } : {}) }, r);
            return r;
          },
          async attachWork(workItemId, request) {
            const r = await base.attachWork(workItemId, request);
            const { say } = request;
            await filed(
              workItemId,
              { attached: r.attached, title: r.item.title, ...(say ? { say } : {}) },
              r,
            );

            return r;
          },
          async queueWork(workItemId, request) {
            const r = await base.queueWork(workItemId, request);
            await filed(workItemId, { title: request.title }, r);
            return r;
          },
        },
      }
    : { ...opts.env, ...files, ...vcs, ...handBack, ...(tracker ? { tracker } : {}) };

  return {
    env,
    moved,
    asked: () => asked,
    filedWork: () => filings.length > 0,
    acknowledge,
    produced: made.produced,
    declared: () => declared?.status,
    message: () => declared?.message,
    afterMerge: () => declared?.afterMerge,
    lesson: () => lessons.outcome(),
  };
}
