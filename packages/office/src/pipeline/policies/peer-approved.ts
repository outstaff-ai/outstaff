import type { NoticePeer, PipelineCondition, PolicyContext, Proposal } from "@outstaff/policy";
import { requesterOf } from "./handover.js";
import { drop, noticePr, openForReview, reviewPrs, said, seenOf } from "./notice-of.js";
import { countsForAsk, noPeerReview, peerApprovers, underPeerReview } from "./peer-review.js";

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
 * the ticket. The peer's approval ends it, or its round that reaches the cap on review rounds without one.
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
function peerApproved(ctx: PolicyContext): Proposal[] {
  const url = said(ctx.event.data["url"]);
  const by = ctx.event.actor.id;
  return peerReviewEnded(ctx, {
    outcome: "approved",
    by: [...peerApprovers(ctx, ctx.pr!).filter((h) => h !== by), by],
    ...(url ? { url } : {}),
  });
}

/** Whether the review is a round: it requests changes or has text. A reply in a thread is not one. */
const isRound = (ctx: PolicyContext) =>
  ctx.event.data["state"] !== "commented" || said(ctx.event.data["body"]) !== undefined;

/**
 * A peer's review that is not an approval: when it is the round that reached `policies.review.max_rounds`, the end of
 * its peer review for the notice (decision 0030), naming the rounds. A request for changes still wakes the peer when the
 * author moves the pull request on (decision 0045), and its approval later tells the human again.
 */
export function peerRound(ctx: PolicyContext): Proposal[] {
  const pr = ctx.pr!;
  const by = ctx.event.actor.id;
  const max = ctx.options.peerReview?.maxRounds;
  const rounds = pr.agentReviews?.find((r) => r.actor === by)?.rounds ?? 0;
  if (!isRound(ctx) || rounds !== max || !countsForAsk(ctx, pr, by)) {
    return drop(
      `${by}'s review did not reach policies.review.max_rounds on a review asked of it: a peer review ends on its approval or at the cap`,
    );
  }

  return peerReviewEnded(ctx, { outcome: "capped", by, rounds });
}

/** A peer's review: its approval, or a round that may reach the cap. */
export const peerReviewed = (ctx: PolicyContext): Proposal[] =>
  ctx.event.data["state"] === "approved" ? peerApproved(ctx) : peerRound(ctx);

/** A review submitted on a pull request, whatever its verdict. */
export const A_REVIEW: PipelineCondition = {
  review_state: ["approved", "changes_requested", "commented", "dismissed"],
};

/**
 * A teammate agent's review of an agent's open pull request that may end a peer review: its approval, or a round
 * that requests changes or comments, which may reach the cap.
 */
export const PEER_REVIEWED: PipelineCondition = {
  all: [
    { review_state: ["approved", "changes_requested", "commented"] },
    { actor_kind: "agent" },
    { not: { actor_is: "author" } },
    { pr_author_kind: "agent" },
    { pr_open: true },
    { not: { pr_draft: true } },
  ],
};
