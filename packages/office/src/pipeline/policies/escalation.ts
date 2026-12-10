import type { PolicyContext, Proposal } from "@outstaff/policy";
import { requesterOf } from "./handover.js";
import { drop, said } from "./notice-of.js";

/**
 * Why the PM's escalation (`agent.escalated`) gives the ticket to no human, if it does not: she gave the ticket on
 * during the round (to an agent, or a human already), it waits on another ticket's question (linked as blocked by it,
 * decision 0034: asked once there), or it has no requester.
 */
export function notEscalated(ctx: PolicyContext): string | undefined {
  const ticket = ctx.ticket as string;
  const pm = ctx.event.actor.id;
  const assignee = ctx.state.assignee(ticket);
  if (assignee?.id !== pm) {
    return `${ticket} is with ${assignee?.id ?? "nobody"}, not with ${pm}, who escalated it: it was given on`;
  }

  const blockers = ctx.state.openBlockers(ticket);
  if (blockers.length > 0) {
    return `${ticket} waits on ${blockers.join(", ")}: the question is asked there, once`;
  }

  return requesterOf(ctx) ? undefined : `${ticket} has no requester to give it to`;
}

/** The most of the PM's own words an escalation notice carries: one line. */
const NOTE_CHARS = 200;

/**
 * The PM's line for the human, from her escalation's message: its first line, at most `NOTE_CHARS` long. The blocked
 * agent's question is already linked, so more words of hers would only repeat it.
 */
function noteOf(message: unknown): { text?: string } {
  const line = said(message)?.trim().split("\n", 1)[0]!.trim();
  if (!line) {
    return {};
  }

  return { text: line.length > NOTE_CHARS ? `${line.slice(0, NOTE_CHARS - 1)}…` : line };
}

/**
 * The PM's escalation (`agent.escalated`): `escalated_to_requester` gives the blocked ticket to the requester, and they
 * are told once, as the PM: the blocked agent's question, linked, then her one line. Nothing when the blocked agent told
 * them itself (`policies.hand_back.blocked_notify: agent`), nor when the escalation gives the ticket to nobody
 * (`notEscalated`).
 */
export function escalatedNotice(ctx: PolicyContext): Proposal[] {
  const ticket = ctx.ticket as string;
  const skip = notEscalated(ctx);
  const human = requesterOf(ctx) as string;
  if (skip) {
    return drop(`nothing to tell: ${skip}`);
  }

  const open = ctx.state.escalatedTo(ticket);
  if (open) {
    return drop(`${open.human} was asked at ${open.at} and has not answered: not asked again`);
  }

  if (ctx.event.data["told"] === true) {
    return drop(
      `the blocked agent told ${human} itself (hand_back.blocked_notify: agent): nothing more`,
    );
  }

  const asker = ctx.state.blockedAgent(ticket);
  return [
    {
      type: "notify",
      as: ctx.event.actor.id,
      human,
      need: "blocked",
      ticket,
      ...(asker ? { question: asker } : {}),
      ...noteOf(ctx.event.data["message"]),
      reason: `${ctx.event.actor.id} cannot unblock ${ticket}: ${human} is asked${asker ? ` ${asker}'s question` : ""}, once`,
    },
  ];
}
