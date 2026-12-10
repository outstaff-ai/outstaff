import type { EscalatedQuestion } from "@outstaff/policy";
import { openBlockers } from "./blocked.js";
import type { WorkstateCore } from "./core.types.js";
import type { HeardEvent } from "./silenced.types.js";
import type { TicketRecord } from "./types.js";

/** Where the open escalations are kept, one subject for the office: they must survive a restart. */
export const ESCALATED_SUBJECT = "escalated_to_human";
const REF = "office";

type Book = Record<string, EscalatedQuestion>;

/** The PM's escalation gives the ticket to its requester: it is still hers, blocked, and waits on no other ticket. */
function escalationOf(
  event: HeardEvent,
  rec: TicketRecord | undefined,
): EscalatedQuestion | undefined {
  const gives =
    rec?.status === "blocked" &&
    rec.assignee?.id === event.actor.id &&
    openBlockers(rec).length === 0;

  return gives && rec.requester ? { human: rec.requester, at: event.at } : undefined;
}

/** A trusted human's act on the ticket: a comment, a move or an assignment answers or takes up the question. */
const byHuman = (event: HeardEvent) =>
  event.type.startsWith("ticket.") &&
  event.actor.kind === "human" &&
  event.data["untrusted"] !== true;

/** An agent gave the ticket to another agent itself (not an office act): the PM recording an answer, for example. */
const givenOn = (event: HeardEvent, rec: TicketRecord | undefined) =>
  event.type === "ticket.assigned" &&
  event.actor.kind === "agent" &&
  typeof event.data["echo"] !== "string" &&
  rec?.assignee?.kind === "agent" &&
  rec.assignee.id !== event.actor.id;

/** The tickets an answer given elsewhere settles (`ticket.decision_given`). */
const decided = (event: HeardEvent): string[] => {
  const list = event.data["tickets"];
  return Array.isArray(list)
    ? list.flatMap((t: { ticket?: unknown }) => (typeof t.ticket === "string" ? [t.ticket] : []))
    : [];
};

/** The tickets the event closes the question of. */
function answered(event: HeardEvent, rec: TicketRecord | undefined): string[] {
  const ticket = event.subject.ticket;
  if (event.type === "ticket.decision_given") {
    return decided(event);
  }

  const done = byHuman(event) || givenOn(event, rec) || event.type === "ticket.closed";
  return done && ticket ? [ticket] : [];
}

/**
 * The questions the PM escalated to a human (`agent.escalated`) and that are still open, by ticket: the work state
 * records one when the escalation gives the ticket to its requester, and forgets it when a trusted human acts on the
 * ticket, an answer given elsewhere settles it, an agent gives the ticket to another agent, or it closes. An agent
 * taking the ticket itself (a round of its own starting) leaves it open. One whose human is no longer the ticket's
 * requester is not reported, and one older than the retention is dropped.
 */
export function createEscalated(
  core: Pick<WorkstateCore, "store" | "clock" | "retentionMs" | "tickets">,
) {
  const { store, clock, tickets } = core;
  let book: Book = {};

  const save = () => {
    const floor = clock.now().getTime() - core.retentionMs;
    book = Object.fromEntries(Object.entries(book).filter(([, e]) => Date.parse(e.at) >= floor));
    return store.upsertSubject(ESCALATED_SUBJECT, REF, book);
  };

  return {
    async load() {
      book = ((await store.getSubject(ESCALATED_SUBJECT, REF))?.data as Book | undefined) ?? {};
    },

    escalatedTo(ticket: string): EscalatedQuestion | undefined {
      const e = book[ticket];
      return e && tickets.get(ticket)?.requester === e.human ? e : undefined;
    },

    /** Takes in an event the office judged: an escalation opens the question, an answer closes it. */
    async heard(event: HeardEvent): Promise<void> {
      const ticket = event.subject.ticket;
      const rec = ticket ? tickets.get(ticket) : undefined;
      const opened = event.type === "agent.escalated" ? escalationOf(event, rec) : undefined;
      const closed = answered(event, rec).filter((t) => book[t]);
      if (opened && ticket) {
        book[ticket] = opened;
      }

      for (const t of closed) {
        delete book[t];
      }

      if (opened || closed.length > 0) {
        await save();
      }
    },
  };
}
