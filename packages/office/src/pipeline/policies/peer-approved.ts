import type { NoticePeer, PipelineCondition, PolicyContext, Proposal } from "@outstaff/policy";
import { requesterOf } from "./handover.js";
import { drop, noticePr, openForReview, reviewPrs, said, seenOf } from "./notice-of.js";
import { noPeerReview, peerApprovers, underPeerReview } from "./peer-review.js";

/** The human a review notice about the ticket goes to: the human it is with, else its requester. */
function reviewerOf(ctx: PolicyContext): string | undefined {
  const assignee = ctx.ticket ? ctx.state.assignee(ctx.ticket) : undefined;
  return assignee?.kind === "human" ? assignee.id : requesterOf(ctx);
}

/** The ticket's other pull requests open for review than the event's. */
function othersOf(ctx: PolicyContext, ticket: string | undefined) {
  const ref = noticePr(ctx.pr!).ref;
  return ticket ? openForReview(ctx, ticket).filter((p) => noticePr(p).ref !== ref) : [];
}

/**
 * A peer review of the event's pull request ended: the review notice held while it ran goes to the human now, saying
 * how it ended (`peer`), unless a peer still reviews it (another role asked, by its paths) or another pull request of
 * the ticket. The peer's approval ends it; the cap on review rounds is to end it the same way.
 */
export function peerReviewEnded(ctx: PolicyContext, peer: NoticePeer): Proposal[] {
  const pr = ctx.pr!;
  const off = noPeerReview(ctx, pr);
  const human = reviewerOf(ctx);
  if (off || !human) {
    return drop(off ? `no notice waited for a peer: ${off}` : "no human to review it");
  }

  const ticket = ctx.ticket;
  const held = underPeerReview(ctx, [pr, ...othersOf(ctx, ticket)]);
  if (held) {
    return drop(`still held for ${human}: ${held}`);
  }

  return [
    {
      type: "notify",
      as: pr.author.person!,
      human,
      need: "review",
      ...(ticket ? { ticket, seen: seenOf(ctx, ticket, human) } : {}),
      prs: ticket ? reviewPrs(ctx, ticket) : [noticePr(pr)],
      peer,
      reason: `${peer.by}'s peer review of ${noticePr(pr).ref} ended (${peer.outcome}): the notice to ${human} waited for it`,
    },
  ];
}

/**
 * A peer approved an agent's pull request: the end of its peer review, naming each peer whose approval ended a review
 * asked of them, this one last, with a link to its review.
 */
export function peerApproved(ctx: PolicyContext): Proposal[] {
  const url = said(ctx.event.data["url"]);
  const by = ctx.event.actor.id;
  return peerReviewEnded(ctx, {
    outcome: "approved",
    by: [...peerApprovers(ctx, ctx.pr!).filter((h) => h !== by), by],
    ...(url ? { url } : {}),
  });
}

/** A review submitted on a pull request, whatever its verdict. */
export const A_REVIEW: PipelineCondition = {
  review_state: ["approved", "changes_requested", "commented", "dismissed"],
};

/** A teammate agent's approval of an agent's open pull request: what ends a peer review. */
export const PEER_APPROVAL: PipelineCondition = {
  all: [
    { review_state: ["approved"] },
    { actor_kind: "agent" },
    { not: { actor_is: "author" } },
    { pr_author_kind: "agent" },
    { pr_open: true },
    { not: { pr_draft: true } },
  ],
};
