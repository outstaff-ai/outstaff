import { eligiblePeers, pathReviews, type PeerReviewOptions, type Resolved } from "@outstaff/core";
import { definePolicy, type PolicyContext, type Proposal } from "@outstaff/policy";
import { repoOf, reviewAsks } from "./peer-review.js";
import type { ReviewAsk } from "./peer-review.types.js";
import { pathScope } from "./peer-scope.js";

/** The kind of a peer's review round. */
export const REVIEW_KIND = "review";

const drop = (reason: string): Proposal[] => [{ type: "drop", reason }];

/** The least busy agent eligible for the ask's role (ties in team order). */
function pickPeer(ctx: PolicyContext, review: PeerReviewOptions, author: string, role: string) {
  const people = eligiblePeers(review, role, author, repoOf(ctx.pr!));
  const load = new Map(people.map((p) => [p.handle, ctx.state.workload(p.handle)]));
  return people.reduce((least, p) => (load.get(p.handle)! < load.get(least.handle)! ? p : least))
    .handle;
}

/** The wake of the peer for the ask, with the instruction rendered for them; by path, scoped to its files. */
function wakePeer(ctx: PolicyContext, ask: ReviewAsk, author: string): Proposal {
  const { role } = ask;
  const handle = pickPeer(ctx, ctx.options.peerReview!, author, role);
  const instruction = ctx.render(ctx.instruction ?? "", { person: handle });
  if ("skip" in instruction) {
    return { type: "drop", reason: `the instruction cannot be rendered: ${instruction.skip}` };
  }

  const scope = ask.files ? ` ${pathScope(role, ask.files)}` : "";
  const paths = ask.files ? ` of the paths it changes (policies.review.paths)` : "";
  return {
    type: "wake",
    person: handle,
    kind: REVIEW_KIND,
    instruction: `${instruction.value}${scope}`,
    reason: `${ctx.matched}; ${handle} is the least busy ${role} who can review ${author}'s pull request${paths}`,
  };
}

/** The roles a push asks by path: those of paths it changes now and did not before, none of whom reviewed it yet. */
function pushedAsks(ctx: PolicyContext, asks: readonly ReviewAsk[]): Resolved<ReviewAsk[]> {
  const review = ctx.options.peerReview!;
  const before = ctx.event.data["filesBefore"];
  if (Object.keys(review.paths).length === 0) {
    return { skip: "a push asks no other review: policies.review.paths names no paths" };
  }

  if (!Array.isArray(before)) {
    return { skip: "a push with no changed paths known before it asks no review by path" };
  }

  const pr = ctx.pr!;
  const asked = new Set(pathReviews(review, before as string[]).map((p) => p.role));
  const reviewed = new Set(
    [...(pr.agentReviews ?? []), ...(pr.verdicts ?? [])].map(
      (r) => review.reviewers.find((p) => p.handle === r.actor)?.role,
    ),
  );

  const fresh = asks.filter((a) => a.files && !asked.has(a.role) && !reviewed.has(a.role));
  return fresh.length > 0
    ? { value: fresh }
    : { skip: "the push changes no path of a role not asked to review it yet" };
}

function decide(ctx: PolicyContext): Proposal[] {
  const review = ctx.options.peerReview;
  if (!review) {
    return drop("peer review is not configured");
  }

  const author = ctx.pr!.author.person!;
  const all = reviewAsks(review, ctx.pr!);
  const asks =
    "value" in all && ctx.event.type === "pr.synchronize" ? pushedAsks(ctx, all.value) : all;

  return "skip" in asks ? drop(asks.skip) : asks.value.map((a) => wakePeer(ctx, a, author));
}

export const policy = definePolicy({
  id: "ready_to_peer",
  summary:
    "An agent's pull request ready for review (opened not as a draft, or a draft marked ready) wakes a peer to review it: the least busy eligible agent (ties in team order) of the first role `policies.review.peers` names for the author's role. Eligible means not the author, with a grant on the repository and an identities.vcs. It also wakes the least busy eligible agent of each role `policies.review.paths` names for the paths it changes, once per role, unless that is the role of the peer: its work item names the matching files and asks for a verdict on those only. A push that first changes a path of a role not asked yet, and none of whom reviewed it, wakes that role then. With nobody eligible no one is woken. Humans' and bots' pull requests are not routed. The office does not request the review on the code host.",
  on: ["pr.opened", "pr.ready_for_review", "pr.synchronize"],
  when: {
    all: [{ pr_author_kind: "agent" }, { pr_open: true }, { not: { pr_draft: true } }],
  },
  instruction:
    "{{pr.author}}'s pull request #{{pr.number}} ({{pr.title}}) in {{pr.repo}} is ready for review, and you are its peer reviewer. Review it as process/peer-review.md says and give your verdict with ost pr review. Do not push to its branch or change its code: the author makes the changes.",
  decides:
    "wake the peer reviewer (kind `review`): the least busy eligible agent of the first role in `policies.review.peers` for the author's role that has one; and one of each role `policies.review.paths` names for the paths it changes, scoped to those files (on a push, only a role whose paths it changes for the first time)",
  decide: (_event, ctx) => decide(ctx),
});
