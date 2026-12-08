import { openSubTickets } from "@outstaff/core";
import { definePolicy, type PipelineEvent, type PolicyContext } from "@outstaff/policy";
import { NOT_PEER_REVIEW } from "./conditions.js";
import { HANDED_IN, withHandedIn } from "./hand-in.js";
import { inReviewWhole } from "./parent-moves.js";
import { handedOver, UNLESS_HANDED_OVER } from "./handover.js";
import { acts } from "./spec.js";

const toReview = acts({ as: "actor", ops: [{ move: "review" }, { assign: "self" }] });

const staysActive = acts({ as: "actor", ops: [{ move: "active" }, { assign: "self" }] });

/**
 * The item's own ticket: to review, with the agent who did the work; a parent with open sub-tickets stays active with the agent
 * instead, until every one of them is in review or closed (`subtickets_in_review_move_parent`).
 */
function ownTicket(event: PipelineEvent, ctx: PolicyContext) {
  const open = ctx.ticket ? openSubTickets(ctx.state, ctx.ticket) : [];
  if (open.length === 0 || !inReviewWhole(ctx, ctx.ticket!)) {
    return toReview.decide(event, ctx);
  }

  const kept = staysActive.decide(event, ctx);
  const why = `${ctx.ticket} has open sub-tickets (${open.join(", ")}): it stays active with ${ctx.event.actor.id} until the last one closes`;
  return kept.map((p) =>
    p.type === "act" ? { ...p, reason: why } : { type: "drop" as const, reason: why },
  );
}

export const policy = definePolicy({
  id: "hand_back_done",
  summary:
    "A hand-back as done moves the ticket to review and keeps it with the agent who did the work, for the agent, unless the agent handed the ticket over to someone else during the work (the requester included); the human is told by `notify_human_on_handoff`, not by the assignment. A ticket with open sub-tickets stays active with the agent instead, unless every sub-ticket is in review or closed. The work item's other tickets awaiting review (the ones it created that are in review, and the ones whose pull request it opened) go to review too, and stay with the agent. A merge round's hand-back leaves the ticket as it is: nothing in it is left for the human; so does a peer's review round, whose ticket is the author's.",
  on: ["agent.handed_back"],
  when: {
    all: [
      { hand_back_status: ["done"] },
      { not: { work_kind: ["merge"] } },
      NOT_PEER_REVIEW,
      { not: { ticket_status: ["blocked", "done", "canceled"] } },
    ],
  },
  decides: `${toReview.decides}, ${UNLESS_HANDED_OVER}; a ticket with open sub-tickets stays \`active\` with the agent instead, unless every sub-ticket is in review or closed; ${HANDED_IN}`,
  decide: (event, ctx) => {
    // No one but the agent takes a ticket in review: one it gave to anyone else, the requester too, was handed over.
    const kept = handedOver(ctx, undefined);
    return withHandedIn(ctx, kept.length > 0 ? kept : ownTicket(event, ctx));
  },
});
