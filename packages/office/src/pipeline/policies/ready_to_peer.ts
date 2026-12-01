import { eligiblePeers, type PeerReviewOptions, type Resolved } from "@outstaff/core";
import { definePolicy, type PolicyContext, type Proposal } from "@outstaff/policy";
import { routeRole } from "#/messaging/routing.js";

/** The kind of a peer's review round. */
export const REVIEW_KIND = "review";

const drop = (reason: string): Proposal[] => [{ type: "drop", reason }];

interface Peer {
  handle: string;
  role: string;
}

/**
 * The peer who reviews the author's pull request in `repo`: the least busy eligible person (ties in team order) of
 * the first role in `roles` that has one; or why nobody is.
 */
function pickPeer(
  ctx: PolicyContext,
  review: PeerReviewOptions,
  author: string,
  roles: readonly string[],
): Resolved<Peer> {
  const { owner, name } = ctx.pr!.ref.repo;
  const repo = `${owner}/${name}`.toLowerCase();
  for (const role of roles) {
    const people = eligiblePeers(review, role, author, repo);
    const load = new Map(people.map((p) => [p.handle, ctx.state.workload(p.handle)]));
    const route = routeRole({ from: author, to: role, people, load });
    if (route.ok) {
      return { value: { handle: route.handle, role } };
    }
  }

  return {
    skip: `no one can review it: no agent of ${roles.join(", ")} other than ${author} has a grant on ${repo} and an identities.vcs`,
  };
}

/** The roles that review the author's pull requests, by its role; or why none do. */
function reviewerRoles(review: PeerReviewOptions, author: string): Resolved<readonly string[]> {
  const role = review.reviewers.find((r) => r.handle === author)?.role;
  const roles = role ? review.peers[role] : undefined;
  if (!role) {
    return { skip: `${author} has no identities.vcs, so its role is not known for peer review` };
  }

  return roles?.length
    ? { value: roles }
    : { skip: `policies.review.peers names no reviewers for ${role}` };
}

/** The wake of the peer, with the instruction rendered for them. */
function wakePeer(ctx: PolicyContext, peer: Peer, author: string): Proposal[] {
  const instruction = ctx.render(ctx.instruction ?? "", { person: peer.handle });
  if ("skip" in instruction) {
    return drop(`the instruction cannot be rendered: ${instruction.skip}`);
  }

  return [
    {
      type: "wake",
      person: peer.handle,
      kind: REVIEW_KIND,
      instruction: instruction.value,
      reason: `${ctx.matched}; ${peer.handle} is the least busy ${peer.role} who can review ${author}'s pull request`,
    },
  ];
}

function decide(ctx: PolicyContext): Proposal[] {
  const review = ctx.options.peerReview;
  const author = ctx.pr?.author.person;
  if (!review || !author) {
    return drop(review ? "the pull request has no agent author" : "peer review is not configured");
  }

  const roles = reviewerRoles(review, author);
  if ("skip" in roles) {
    return drop(roles.skip);
  }

  const peer = pickPeer(ctx, review, author, roles.value);
  return "skip" in peer ? drop(peer.skip) : wakePeer(ctx, peer.value, author);
}

export const policy = definePolicy({
  id: "ready_to_peer",
  summary:
    "An agent's pull request ready for review (opened not as a draft, or a draft marked ready) wakes a peer to review it: the least busy eligible agent (ties in team order) of the first role `policies.review.peers` names for the author's role. Eligible means not the author, with a grant on the repository and an identities.vcs. With nobody eligible no one is woken. Humans' and bots' pull requests are not routed. The office does not request the review on the code host.",
  on: ["pr.opened", "pr.ready_for_review"],
  when: {
    all: [{ pr_author_kind: "agent" }, { pr_open: true }, { not: { pr_draft: true } }],
  },
  instruction:
    "{{pr.author}}'s pull request #{{pr.number}} ({{pr.title}}) in {{pr.repo}} is ready for review, and you are its peer reviewer. Review it as process/peer-review.md says and give your verdict with ost pr review. Do not push to its branch or change its code: the author makes the changes.",
  decides:
    "wake the peer reviewer (kind `review`): the least busy eligible agent of the first role in `policies.review.peers` for the author's role that has one",
  decide: (_event, ctx) => decide(ctx),
});
