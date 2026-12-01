import {
  definePolicy,
  type PipelineCondition,
  type PipelineEvent,
  type PolicyContext,
} from "@outstaff/policy";
import { AGENT_PR_OPEN } from "./conditions.js";

/** Checks that let a merge go ahead: green, or none to wait for. */
const GREEN = new Set(["success", "none"]);

/** What a review must be to make the pull request ready: an allowed approver's approval. */
const APPROVAL: PipelineCondition = { all: [{ approver: true }, { review_state: ["approved"] }] };

/**
 * A teammate agent's approval in a later round of its review: it re-reviewed after it requested changes or only
 * commented, so it may lift the last request for changes that blocked the merge.
 */
function reApproved(ctx: PolicyContext): boolean {
  const { actor, data } = ctx.event;
  const rounds = ctx.pr!.agentReviews?.find((r) => r.actor === actor.id)?.rounds ?? 0;
  return actor.kind === "agent" && data["state"] === "approved" && rounds > 1;
}

/**
 * Whose request for changes still stands on the pull request, which is approved (the `when`), so it has verdicts. The
 * code host blocks the merge until that reviewer approves, whoever else approved; an allowed approver's makes it not
 * approved, so here it is anyone else's.
 */
const blockers = (ctx: PolicyContext): string[] =>
  ctx.pr!.verdicts!.filter((v) => v.state === "changes_requested").map((v) => v.actor);

/** Why the review, or the reviews that stand, keep the pull request from merging now; undefined when nothing does. */
function reviewIssue(event: PipelineEvent, ctx: PolicyContext): string | undefined {
  if (event.type === "pr.review_submitted" && !ctx.check(APPROVAL).ok && !reApproved(ctx)) {
    return "the review is not an approval by an allowed approver (policies.merge.approvers), nor a teammate's approval after its re-review";
  }

  const blocking = blockers(ctx);
  return blocking.length > 0
    ? `the request for changes by ${blocking.join(", ")} still stands: the code host blocks the merge until each of them approves`
    : undefined;
}

/** Why the pull request is not ready to merge now, or undefined when it is. */
function notReady(event: PipelineEvent, ctx: PolicyContext): string | undefined {
  const pr = ctx.pr!;
  const scope = ctx.options.mergeRepos;
  const repo = `${pr.ref.repo.owner}/${pr.ref.repo.name}`.toLowerCase();
  if (scope && !scope.includes(repo)) {
    return `${repo} is not in policies.merge.repos`;
  }

  const review = reviewIssue(event, ctx);
  if (review) {
    return review;
  }

  const ci = pr.ci ?? "none";
  return GREEN.has(ci) ? undefined : `its checks are ${ci}: the wake waits for them to pass`;
}

export const policy = definePolicy({
  id: "merge_ready",
  summary:
    "An agent's approved pull request that may be ready to merge wakes its author to decide (policies.merge.on_approval): an allowed approver approves it with its checks green, a teammate approves it after its re-review while an allowed approver's approval stands, its checks turn green, or the pull request it was stacked on merges. Not while anyone's request for changes stands: the code host blocks the merge until that reviewer approves, and the trace names whose.",
  on: ["pr.review_submitted", "pr.ci_passed", "pr.base_merged"],
  when: { all: [AGENT_PR_OPEN, { pr_draft: false }, { pr_approved: true }] },
  instruction:
    "#{{pr.number}} ({{pr.title}}) is approved and may be ready to merge. Decide whether to merge it now, wait, or coordinate first; follow the repository's instructions on merging.",
  decides:
    "wake `author` (kind `merge`) with the merge context, when its checks are green, no request for changes stands and the repository is in `policies.merge.repos`",
  decide(event, ctx) {
    const why = notReady(event, ctx);
    return why
      ? [{ type: "drop", reason: `not ready to merge: ${why}` }]
      : ctx.wake({ person: "author", kind: "merge" });
  },
});
