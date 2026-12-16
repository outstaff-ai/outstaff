import type { WorkflowEvent } from "@outstaff/core";
import type { Closing, RefreshCtx, TicketOps, UnblockOps, WorkstateCore } from "./core.types.js";
import { createBlockNudges } from "./block-nudges.js";
import type { BlockNudges } from "./block-nudges.types.js";
import { isTerminal } from "./derive.js";
import { openBlockers } from "./blocked.js";
import { openedForReview, splitOfOneAgent, stackOf } from "./stack.js";
import { recordSynthetic, WORKSTATE_ACTOR } from "./synthetic.js";
import type { PrRecord, TicketRecord } from "./types.js";

type Actor = WorkflowEvent["actor"];

/** The ticket was open when last read and is done or canceled now. A ticket first seen closed was not just closed. */
const closedNow = (prev: TicketRecord | undefined, rec: TicketRecord | undefined) =>
  prev !== undefined && !prev.goneAt && !isTerminal(prev.status) && isTerminal(rec?.status);

/**
 * The statuses a ticket waits on its blockers in: blocked, or the backlog, where a ticket of an approved initiative
 * starts when its blockers close (decision 0032; the policies judge the approval).
 */
const WAITING = new Set(["blocked", "backlog"]);

/** A blocked or backlog ticket none of whose blockers is still open. */
const nothingBlocks = (rec: TicketRecord | undefined): rec is TicketRecord =>
  rec !== undefined &&
  !rec.goneAt &&
  WAITING.has(rec.status ?? "") &&
  (rec.blockedBy ?? []).every((b) => isTerminal(b.status));

/** Who closed the ticket: the actor of the move that closed it, else who the caller says changed it. */
function closerOf(closing: Closing): Actor | undefined {
  const { event, by } = closing;
  return event?.type === "ticket.moved" ? event.actor : by;
}

/** A close by an untrusted human stops and unblocks nothing: the pipeline records the events and drops them. */
const untrusted = (c: Closing) => (c.event?.data["untrusted"] === true ? { untrusted: true } : {});

const closedBy = (c: Closing) => {
  const closer = closerOf(c);
  return closer ? { closedBy: { ...closer } } : {};
};

/** When the ticket closed: when it entered its status, else when it was last read. */
const closedAt = (rec: TicketRecord) => rec.statusSince ?? rec.updatedAt;

/**
 * Re-reads a ticket. When that finds it just closed, it raises `ticket.closed` on it, naming who closed it, and each
 * ticket it blocks is read again: each one in the blocked status that nothing else blocks any more gets one
 * `ticket.unblocked`, naming the ticket that closed. Each is raised once per closing. A blocker's pull request that
 * opens for review raises it too, with the pull requests to stack on (`stackDependents`, decision 0044).
 */
export function createUnblock(core: WorkstateCore, ticketOps: TicketOps): UnblockOps & BlockNudges {
  const nudges = createBlockNudges(core);
  const { store, clock, tickets, logger } = core;
  const { refreshTicket } = ticketOps;

  /**
   * The parent the ticket shares with its blocker, and that parent's agent, read again: a sibling's close also wakes
   * the agent on the parent (`unblocked_to_ready` leaves the wake to that).
   */
  const sharedParent = async (rec: TicketRecord, blocker: TicketRecord) => {
    if (!rec.parent || rec.parent !== blocker.parent) {
      // A backlog ticket's parent decides whether its initiative is approved: read it as it is now.
      if (rec.parent && rec.status === "backlog") {
        await refreshTicket(rec.parent);
      }

      return {};
    }

    await refreshTicket(rec.parent);
    const assignee = tickets.get(rec.parent)?.assignee;
    return {
      parent: rec.parent,
      ...(assignee?.kind === "agent" ? { parentAgent: assignee.id } : {}),
    };
  };

  const raise = async (ctx: RefreshCtx, rec: TicketRecord, blocker: TicketRecord, c: Closing) => {
    const event: WorkflowEvent = {
      type: "ticket.unblocked",
      subject: { ticket: rec.key },
      actor: { ...WORKSTATE_ACTOR },
      data: {
        blocker: blocker.key,
        blockerTitle: blocker.title,
        ...(await sharedParent(rec, blocker)),
        ...closedBy(c),
        ...untrusted(c),
        at: clock.now().toISOString(),
      },
    };

    await recordSynthetic(
      store,
      ctx,
      event,
      `ticket.unblocked:${rec.key}:${blocker.key}:${closedAt(blocker)}`,
    );

    logger.info(
      `workstate: ticket.unblocked on ${rec.key}, its last blocker ${blocker.key} closed`,
    );
  };

  const raiseClosed = async (ctx: RefreshCtx, rec: TicketRecord, c: Closing) => {
    const event: WorkflowEvent = {
      type: "ticket.closed",
      subject: { ticket: rec.key },
      actor: { ...WORKSTATE_ACTOR },
      data: { status: rec.status, ...closedBy(c), ...untrusted(c), at: closedAt(rec) },
    };

    await recordSynthetic(store, ctx, event, `ticket.closed:${rec.key}:${closedAt(rec)}`);
  };

  const unblockDependents = async (ctx: RefreshCtx, blocker: TicketRecord, c: Closing) => {
    for (const key of blocker.blocks ?? []) {
      await refreshTicket(key);
      const rec = tickets.get(key);
      if (nothingBlocks(rec)) {
        await raise(ctx, rec, blocker, c);
      } else if (rec && c.event?.data["untrusted"] !== true) {
        await nudges.nudge(ctx, key, {
          kind: "blocker",
          ref: blocker.key,
          why: `its blocker ${blocker.key} closed; ${openBlockers(rec).join(", ")} still block it`,
        });
      }
    }
  };

  /**
   * Reads a ticket the blocker blocks again, and raises `ticket.unblocked` on it when it is blocked and its open
   * blockers all have a pull request open for review, with those to stack on: once per ticket, blocker and pull request.
   */
  const stackOn = async (ctx: RefreshCtx, key: string, blocker: TicketRecord, pr: PrRecord) => {
    await refreshTicket(key);
    const rec = tickets.get(key);
    const stack = rec && !splitOfOneAgent(core, rec, blocker) ? stackOf(core, rec) : undefined;
    if (!stack) {
      return;
    }

    const event: WorkflowEvent = {
      type: "ticket.unblocked",
      subject: { ticket: key },
      actor: { ...WORKSTATE_ACTOR },
      data: {
        blocker: blocker.key,
        blockerTitle: blocker.title,
        stack,
        at: clock.now().toISOString(),
      },
    };

    const opened = core.prSubject(pr.ref);
    await recordSynthetic(store, ctx, event, `ticket.unblocked:${key}:${blocker.key}:${opened}`);
    logger.info(
      `workstate: ticket.unblocked on ${key}, ${opened} of its blocker ${blocker.key} is open for review: stack on it`,
    );
  };

  return {
    ...nudges,
    async stackDependents(ctx, pr, prev) {
      if (!core.tracker || !openedForReview(pr, prev)) {
        return;
      }

      // Read again for its links: the tickets it blocks.
      await refreshTicket(pr.ticket!);
      const blocker = tickets.get(pr.ticket!);
      for (const key of blocker?.blocks ?? []) {
        await stackOn(ctx, key, blocker!, pr);
      }
    },
    async refreshAndUnblock(ctx, key, closing = {}) {
      const prev = tickets.get(key);
      await refreshTicket(key, closing.event);
      const rec = tickets.get(key);
      if (core.tracker && closedNow(prev, rec)) {
        await raiseClosed(ctx, rec!, closing);
        await unblockDependents(ctx, rec!, closing);
      }
    },
  };
}
