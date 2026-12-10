import type { PolicyContext, Proposal } from "@outstaff/policy";
import { startLeftAlone } from "./conditions.js";

/** The human a hand-back gives the ticket to: its requester, else the team's fallback. */
export function requesterOf(ctx: PolicyContext): string | undefined {
  const requester = ctx.ticket ? ctx.state.requester(ctx.ticket) : undefined;
  return requester ?? ctx.options.fallbackRequester;
}

/**
 * Whether the ticket is still with whom the round found it, in a round whose start left it alone (a comment's round
 * on a blocked ticket, or a round queued before the ticket went to a human): the agent gave it to nobody.
 */
function stillAsFound(ctx: PolicyContext, assignee: string): boolean {
  const before = ctx.event.data["before"] as
    | { status?: string; assignee?: { id?: string }; escalated?: boolean }
    | null
    | undefined;

  return startLeftAlone(ctx.event.data["kind"], before) && before?.assignee?.id === assignee;
}

/**
 * The drop of a hand-back that leaves its ticket alone: during the work the agent gave the ticket to someone other
 * than `to`, where the hand-back would put it, and a hand-back never undoes a hand-over. None while the ticket is
 * still the agent's (assigned to it, or to nobody), already with `to`, or still with whom a round whose start left it
 * alone found it with.
 */
export function handedOver(ctx: PolicyContext, to: string | undefined): Proposal[] {
  const { ticket } = ctx;
  const assignee = ticket ? ctx.state.assignee(ticket) : undefined;
  const actor = ctx.event.actor.id;
  if (!assignee || assignee.id === actor || assignee.id === to || stillAsFound(ctx, assignee.id)) {
    return [];
  }

  return [
    {
      type: "drop",
      reason: `${actor} handed ${ticket} over to ${assignee.kind} ${assignee.id} during the work, and a hand-back does not undo a hand-over`,
    },
  ];
}

/** What every hand-back policy decides besides its act, in words for the reference. */
export const UNLESS_HANDED_OVER = "unless the agent handed the ticket over to someone else";

/**
 * Why the office took a `silent` hand-back as blocked, when it did: the agent handed the ticket back silent before,
 * and nobody else acted on it since. The reason of the blocked hand-back's decisions, so the trace says it.
 */
export function silentAgain(ctx: PolicyContext): string | undefined {
  const why = ctx.event.data["silentAgain"];
  return typeof why === "string" ? why : undefined;
}
