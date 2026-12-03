import { TICKET_KEY, type WorkflowEvent } from "@outstaff/core";
import type { Feedback } from "@outstaff/protocol";
import { chatFeedbackOf, feedbackOf } from "#/work-feedback.js";
import { blockedAgent } from "./blocked.js";
import type { RefreshCtx, TicketOps, WorkstateCore } from "./core.types.js";
import type { DecidedTicket, Decisions, TicketDecision } from "./decisions.types.js";
import { personForRole } from "./derive.js";
import { recordSynthetic, WORKSTATE_ACTOR } from "./synthetic.js";
import type { TicketRecord } from "./types.js";

const ANY_KEY = new RegExp(`\\b(${TICKET_KEY})\\b`, "g");

/** The answers each ticket was already raised for, so the same answer never wakes the PM twice for it. */
const ANSWERED = "decision_answer";

/** The latest decision given for each ticket, by ticket key, which the board sweep reads. */
export const TICKET_DECISION = "ticket_decision";

const ANSWERS = new Set<WorkflowEvent["type"]>([
  "ticket.commented",
  "doc.commented",
  "chat.message",
]);

const DECISION = /^\s*Decision:/;

const text = (v: unknown) => (typeof v === "string" ? v : "");

/** A trusted human's ticket comment, document comment or chat message, with text. */
const isAnswer = (event: WorkflowEvent) =>
  ANSWERS.has(event.type) &&
  event.actor.kind === "human" &&
  event.data["untrusted"] !== true &&
  text(event.data["body"]).trim() !== "";

/** The ticket keys the answer names: in its text, and for a document comment in the text it is anchored to. */
const namedKeys = (event: WorkflowEvent): string[] => {
  const words = `${text(event.data["body"])}\n${text(event.data["anchorText"])}`;
  return [...new Set([...words.matchAll(ANY_KEY)].map((m) => m[1]!.toUpperCase()))];
};

/** The chat message a `chat.message` is, the same whichever agent it was written to. */
const chatMessageId = (event: WorkflowEvent): string | undefined => {
  const message = event.data["message"] as { channel?: string; messageId?: string } | undefined;
  return message?.messageId ? `chat:${message.channel ?? ""}:${message.messageId}` : undefined;
};

/** What identifies the answer, the same on every delivery: the chat message, else the comment, else its time. */
function answerId(event: WorkflowEvent): string {
  const chat = event.type === "chat.message" ? chatMessageId(event) : undefined;
  const id = event.data["commentId"] ?? event.data["url"] ?? event.data["at"];
  const where = event.subject.doc ?? event.subject.ticket ?? "";
  return chat ?? `${event.type}:${where}:${String(id)}:${event.actor.id}`;
}

const answerOf = (event: WorkflowEvent): Feedback | undefined =>
  event.type === "chat.message" ? chatFeedbackOf(event) : feedbackOf(event);

const blocked = (rec: TicketRecord | undefined): rec is TicketRecord =>
  rec?.status === "blocked" && !rec.goneAt;

/**
 * Blocked, and waiting on a human: with a human, or with the PM, who holds a ticket while it waits on the question
 * another ticket asks a human.
 */
export function waitsOnHuman(
  core: Pick<WorkstateCore, "team">,
  rec: TicketRecord | undefined,
): rec is TicketRecord {
  const pm = personForRole(core, "pm");
  return blocked(rec) && (rec.assignee?.kind === "human" || (!!pm && rec.assignee?.id === pm));
}

/**
 * Raises `ticket.decision_given` once per answer when a trusted human answers, on a ticket, in a document comment or in
 * chat, what blocked tickets wait on: each ticket it names that is blocked and waits on a human (with a human, or with
 * the PM), each blocked ticket one of those blocks, and the blocked parent of one. The ticket a ticket comment is on is
 * left to the comment's own wake. A ticket is raised for the same answer only once, across restarts. A ticket key the
 * tracker cannot read is skipped.
 */
export function createDecisions(core: WorkstateCore, ticketOps: Pick<TicketOps, "ensureTicket">) {
  const { store, tickets, work, workers, logger } = core;

  /** The ticket, read once when the work state does not know it yet; nothing when the tracker cannot read it. */
  const read = async (key: string) => {
    try {
      return (await ticketOps.ensureTicket(key)) ? tickets.get(key) : undefined;
    } catch (error) {
      logger.warn(`workstate: could not read ${key}, named in an answer`, { error: String(error) });
      return undefined;
    }
  };

  const listed = (rec: TicketRecord, why: string): DecidedTicket => {
    const agent = blockedAgent(rec, work.get(rec.key) ?? []) ?? workers.get(rec.key);
    return {
      ticket: rec.key,
      ...(rec.assignee ? { holder: rec.assignee.id } : {}),
      ...(agent ? { agent } : {}),
      why,
    };
  };

  /** The blocked tickets that wait on the named one: the ones it blocks, and its parent. */
  const waitingOn = (rec: TicketRecord): DecidedTicket[] => {
    const deps = [...tickets.values()].filter(
      (t) => (rec.blocks?.includes(t.key) || t.blockedBy?.some((b) => b.key === rec.key)) ?? false,
    );

    const parent = rec.parent ? tickets.get(rec.parent) : undefined;
    return [
      ...deps.filter(blocked).map((t) => listed(t, `blocked by ${rec.key}`)),
      ...(blocked(parent) ? [listed(parent, `parent of ${rec.key}`)] : []),
    ];
  };

  /** The tickets the answer settles, each once, without the ticket a ticket comment is on. */
  const settled = async (event: WorkflowEvent): Promise<DecidedTicket[]> => {
    const found = new Map<string, DecidedTicket>();
    for (const key of namedKeys(event)) {
      const rec = await read(key);
      if (waitsOnHuman(core, rec)) {
        for (const t of [listed(rec, "named in the answer"), ...waitingOn(rec)]) {
          found.set(t.ticket, found.get(t.ticket) ?? t);
        }
      }
    }

    if (event.type === "ticket.commented") {
      found.delete(event.subject.ticket ?? "");
    }

    return [...found.values()];
  };

  /** The tickets not raised for this answer yet. */
  const unraised = async (list: DecidedTicket[], id: string) => {
    const out: DecidedTicket[] = [];
    for (const t of list) {
      if (!(await store.getSubject(ANSWERED, `${t.ticket}|${id}`))) {
        out.push(t);
      }
    }

    return out;
  };

  /** Once the event is recorded: each ticket is marked raised for the answer, and its decision kept for the sweep. */
  const mark = async (list: DecidedTicket[], id: string, answer: Feedback | undefined) => {
    const at = core.clock.now().toISOString();
    const decision: TicketDecision = { at, ...(answer?.url ? { url: answer.url } : {}) };
    for (const t of list) {
      await store.upsertSubject(ANSWERED, `${t.ticket}|${id}`, { at });
      await store.upsertSubject(TICKET_DECISION, t.ticket, decision);
    }
  };

  /** A `Decision:` comment on a ticket, by a trusted human or an agent, is the decision given for it. */
  const noteDecision = async (event: WorkflowEvent) => {
    const on = event.subject.ticket;
    const trusted = event.actor.kind !== "automation" && event.data["untrusted"] !== true;
    if (
      event.type !== "ticket.commented" ||
      !on ||
      !trusted ||
      !DECISION.test(text(event.data["body"]))
    ) {
      return;
    }

    const url = text(event.data["url"]);
    const decision: TicketDecision = {
      at: core.clock.now().toISOString(),
      ...(url ? { url } : {}),
    };

    await store.upsertSubject(TICKET_DECISION, on, decision);
  };

  return {
    async onAnswer(ctx: RefreshCtx, event: WorkflowEvent) {
      await noteDecision(event);
      if (!isAnswer(event)) {
        return;
      }

      const id = answerId(event);
      const answer = answerOf(event);
      const list = await unraised(await settled(event), id);
      if (list.length === 0) {
        return;
      }

      const raised: WorkflowEvent = {
        type: "ticket.decision_given",
        subject: { ticket: list[0]!.ticket },
        actor: { ...WORKSTATE_ACTOR },
        data: {
          tickets: list,
          by: event.actor.id,
          ...(answer ? { answer } : {}),
          at: core.clock.now().toISOString(),
        },
      };

      const keys = list.map((t) => t.ticket).join(",");
      await recordSynthetic(store, ctx, raised, `ticket.decision_given:${id}:${keys}`);
      await mark(list, id, answer);
      logger.info(`workstate: ticket.decision_given on ${keys}: ${event.actor.id} answered`);
    },
  } satisfies Decisions;
}
