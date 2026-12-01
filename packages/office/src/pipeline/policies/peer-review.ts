import {
  eligiblePeers,
  type PeerReviewOptions,
  type Resolved,
  type WorkflowPr,
} from "@outstaff/core";
import type { PolicyContext } from "@outstaff/policy";

/** The pull request's repository, as lowercase `owner/name`. */
export const repoOf = (pr: WorkflowPr) => `${pr.ref.repo.owner}/${pr.ref.repo.name}`.toLowerCase();

const refOf = (pr: WorkflowPr) => `${pr.ref.repo.owner}/${pr.ref.repo.name}#${pr.ref.number}`;

/** The roles that review the author's pull requests, by its role; or why none do. */
export function reviewerRoles(
  review: PeerReviewOptions,
  author: string,
): Resolved<readonly string[]> {
  const role = review.reviewers.find((r) => r.handle === author)?.role;
  const roles = role ? review.peers[role] : undefined;
  if (!role) {
    return { skip: `${author} has no identities.vcs, so its role is not known for peer review` };
  }

  return roles?.length
    ? { value: roles }
    : { skip: `policies.review.peers names no reviewers for ${role}` };
}

/**
 * Why no peer reviews the pull request, as `ready_to_peer` decides it: peer review is off, the author is no agent, no
 * role reviews the author's, or no one of those roles is eligible. Undefined when a peer is asked to review it.
 */
export function noPeerReview(ctx: PolicyContext, pr: WorkflowPr): string | undefined {
  const review = ctx.options.peerReview;
  const author = pr.author.person;
  if (!review || !author) {
    return review ? "the pull request has no agent author" : "peer review is off";
  }

  const roles = reviewerRoles(review, author);
  if ("skip" in roles) {
    return roles.skip;
  }

  const repo = repoOf(pr);
  return roles.value.some((role) => eligiblePeers(review, role, author, repo).length > 0)
    ? undefined
    : `no agent of ${roles.value.join(", ")} other than ${author} can review it`;
}

/** The teammate agent whose approval stands on the pull request, if one's does: the end of its peer review. */
export const peerApprover = (pr: WorkflowPr): string | undefined =>
  pr.verdicts?.find(
    (v) => v.kind === "agent" && v.actor !== pr.author.person && v.state === "approved",
  )?.actor;

/**
 * Whether a teammate agent reviewed the pull request `policies.review.max_rounds` times without approving it: the loop
 * ended, and the human decides (decision 0030).
 */
const peerCapped = (review: PeerReviewOptions, pr: WorkflowPr) =>
  (pr.agentReviews ?? []).some((r) => r.actor !== pr.author.person && r.rounds >= review.maxRounds);

/** Whether a trusted human gave a verdict on the pull request: they review it already, so it waits for no peer. */
const humanReviewed = (pr: WorkflowPr) => pr.verdicts?.some((v) => v.kind === "human") ?? false;

/**
 * Why a review notice about these pull requests waits: a peer reviews one of them and has not approved it (decision
 * 0030). Undefined when none is under peer review: no peer reviews it, a peer approved it, a peer reached
 * `policies.review.max_rounds` without approving it, or a human reviewed it already.
 */
export function underPeerReview(
  ctx: PolicyContext,
  prs: readonly WorkflowPr[],
): string | undefined {
  const waiting = prs.find(
    (pr) =>
      !noPeerReview(ctx, pr) &&
      !peerApprover(pr) &&
      !humanReviewed(pr) &&
      !peerCapped(ctx.options.peerReview!, pr),
  );

  return waiting
    ? `a peer reviews ${refOf(waiting)} and has not approved it: the notice goes when the peer approves, or reaches policies.review.max_rounds`
    : undefined;
}
