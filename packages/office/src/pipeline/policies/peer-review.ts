import {
  eligiblePeers,
  pathReviews,
  type PeerReviewOptions,
  type Resolved,
  type WorkflowPr,
} from "@outstaff/core";
import type { PolicyContext } from "@outstaff/policy";
import type { ReviewAsk } from "./peer-review.types.js";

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

/** The first role of `roles` with someone eligible to review the author's pull request in `repo`. */
const firstEligible = (
  review: PeerReviewOptions,
  roles: readonly string[],
  author: string,
  repo: string,
) => roles.find((role) => eligiblePeers(review, role, author, repo).length > 0);

/** The review by the author's role, with the role of the peer it asks; or why there is none. */
function byRole(review: PeerReviewOptions, author: string, repo: string): Resolved<ReviewAsk> {
  const roles = reviewerRoles(review, author);
  if ("skip" in roles) {
    return roles;
  }

  const role = firstEligible(review, roles.value, author, repo);
  return role
    ? { value: { role } }
    : {
        skip: `no one can review it: no agent of ${roles.value.join(", ")} other than ${author} has a grant on ${repo} and an identities.vcs`,
      };
}

/**
 * The reviews the office asks for on an agent's pull request: one by the author's role, the first of its peer roles with
 * someone eligible, and one by each role whose paths it changes with someone eligible, unless that is the role of the
 * first; or why none is asked for.
 */
export function reviewAsks(review: PeerReviewOptions, pr: WorkflowPr): Resolved<ReviewAsk[]> {
  const author = pr.author.person;
  if (!author) {
    return { skip: "the pull request has no agent author" };
  }

  const repo = repoOf(pr);
  const first = byRole(review, author, repo);
  const role = "value" in first ? first.value.role : undefined;
  const paths = pathReviews(review, pr.files ?? [])
    .filter((p) => p.role !== role && eligiblePeers(review, p.role, author, repo).length > 0)
    .map((p): ReviewAsk => ({ role: p.role, files: p.files }));

  if ("skip" in first) {
    return paths.length > 0 ? { value: paths } : first;
  }

  return { value: [first.value, ...paths] };
}

/**
 * Why no peer reviews the pull request, as `ready_to_peer` decides it: peer review is off, the author is no agent, no
 * role reviews the author's or the paths it changes, or no one of those roles is eligible. Undefined when a peer is
 * asked to review it.
 */
export function noPeerReview(ctx: PolicyContext, pr: WorkflowPr): string | undefined {
  const review = ctx.options.peerReview;
  if (!review) {
    return "peer review is off";
  }

  const asks = reviewAsks(review, pr);
  return "skip" in asks ? asks.skip : undefined;
}

/** The role of a teammate agent who can review, by its handle. */
const roleOf = (review: PeerReviewOptions, handle: string): string =>
  review.reviewers.find((r) => r.handle === handle)?.role ?? "";

/**
 * Whether a teammate agent's review counts for the ask: by path, an agent of its role; by the author's role, any
 * teammate but one of a role asked by path, whose review is of its own part.
 */
function countsFor(review: PeerReviewOptions, asks: readonly ReviewAsk[], ask: ReviewAsk) {
  const pathRoles = new Set(asks.filter((a) => a.files).map((a) => a.role));
  return (handle: string) => {
    const role = roleOf(review, handle);
    return ask.files ? role === ask.role : !pathRoles.has(role);
  };
}

/** The teammate agents whose approval stands on the pull request, in the order they approved. */
const approvers = (pr: WorkflowPr) =>
  (pr.verdicts ?? [])
    .filter((v) => v.kind === "agent" && v.actor !== pr.author.person && v.state === "approved")
    .map((v) => v.actor);

/**
 * Whether the ask's review ended: a teammate it counts approved, or reviewed `policies.review.max_rounds` times without
 * approving it, and the human decides (decision 0030).
 */
function settled(review: PeerReviewOptions, pr: WorkflowPr, asks: readonly ReviewAsk[]) {
  return (ask: ReviewAsk) => {
    const counts = countsFor(review, asks, ask);
    const capped = (pr.agentReviews ?? []).some(
      (r) => r.actor !== pr.author.person && r.rounds >= review.maxRounds && counts(r.actor),
    );

    return capped || approvers(pr).some(counts);
  };
}

/** The asks of the pull request a peer still reviews (none approved it or reached the cap), of how many asked. */
function openAsks(review: PeerReviewOptions, pr: WorkflowPr): { open: ReviewAsk[]; of: number } {
  const asks = reviewAsks(review, pr);
  const all = "skip" in asks ? [] : asks.value;
  return { open: all.filter((a) => !settled(review, pr, all)(a)), of: all.length };
}

/** Whether a teammate's review counts for a review the office asks of the pull request: none with no ask. */
function countsForAny(ctx: PolicyContext, pr: WorkflowPr): (handle: string) => boolean {
  const review = ctx.options.peerReview;
  const asks = review ? reviewAsks(review, pr) : undefined;
  if (!review || !asks || "skip" in asks) {
    return () => false;
  }

  return (handle) => asks.value.some((a) => countsFor(review, asks.value, a)(handle));
}

/** The teammate agents whose approval stands on the pull request and ended an asked review, in the order they approved. */
export const peerApprovers = (ctx: PolicyContext, pr: WorkflowPr): string[] =>
  approvers(pr).filter(countsForAny(ctx, pr));

/** Whether the teammate's review counts for a review the office asks of the pull request. */
export const countsForAsk = (ctx: PolicyContext, pr: WorkflowPr, handle: string): boolean =>
  countsForAny(ctx, pr)(handle);

/**
 * The review by path the teammate is asked for on the pull request: the files of its role's paths, unless the role
 * reviews it whole by the author's role. Undefined when it reviews the whole pull request.
 */
export function pathAskOf(
  ctx: PolicyContext,
  pr: WorkflowPr,
  handle: string,
): ReviewAsk | undefined {
  const review = ctx.options.peerReview;
  const role = review ? roleOf(review, handle) : undefined;
  const asks = review ? reviewAsks(review, pr) : undefined;
  return asks && "value" in asks ? asks.value.find((a) => a.files && a.role === role) : undefined;
}

/** Whether a trusted human gave a verdict on the pull request: they review it already, so it waits for no peer. */
const humanReviewed = (pr: WorkflowPr) => pr.verdicts?.some((v) => v.kind === "human") ?? false;

/**
 * Why a review notice about these pull requests waits: a peer asked to review one of them has not approved it
 * (decision 0030), each of them when several roles are asked. Undefined when none is under peer review: no peer
 * reviews it, each asked approved it or reached `policies.review.max_rounds` without approving it, or a human reviewed
 * it already.
 */
export function underPeerReview(
  ctx: PolicyContext,
  prs: readonly WorkflowPr[],
): string | undefined {
  const review = ctx.options.peerReview;
  for (const pr of review ? prs.filter((p) => !humanReviewed(p)) : []) {
    const { open, of } = openAsks(review!, pr);
    if (open.length > 0) {
      const paths = open.filter((a) => a.files).map((a) => a.role);
      const which = paths.length > 0 ? ` (${paths.join(", ")}, by the paths it changes)` : "";
      return `a peer reviews ${refOf(pr)}${which} and has not approved it: the notice goes when ${of > 1 ? "each" : "the"} peer approves, or reaches policies.review.max_rounds`;
    }
  }

  return undefined;
}
