import { DEFAULT_REVIEW_MAX_ROUNDS, type WorkflowPr } from "@outstaff/core";
import {
  definePolicy,
  type PipelineCondition,
  type PolicyContext,
  type Proposal,
} from "@outstaff/policy";
import { AGENT_PR_OPEN, HUMAN } from "./conditions.js";
import { pathAskOf } from "./peer-review.js";
import { pathScope } from "./peer-scope.js";

/** The kind of a teammate's review round after the pull request moved on since its review. */
export const RE_REVIEW_KIND = "re_review";

/** What woke the reviewer: the author answered (pushed, replied or commented), or a trusted human approved. */
type Cause = "answer" | "approval";

/** A teammate agent whose latest review on the pull request still stands, and how many rounds it reviewed. */
interface Standing {
  handle: string;
  stance: "changes_requested" | "commented";
  rounds: number;
}

/** The author replied or commented on the pull request. */
const AUTHOR: PipelineCondition = { actor_is: "author" };

/** A trusted human approved it (an untrusted person's event never reaches a policy). */
const HUMAN_APPROVAL: PipelineCondition = { all: [HUMAN, { review_state: ["approved"] }] };

const drop = (reason: string): Proposal[] => [{ type: "drop", reason }];

/**
 * A push to the pull request (the work state saw a new head commit) or the author's reply or comment answer the
 * review; a trusted human's approval goes over it. Anything else, such as a bot's comment, moves nothing on.
 */
function causeOf(ctx: PolicyContext): Cause | undefined {
  if (ctx.event.type === "pr.synchronize" || ctx.check(AUTHOR).ok) {
    return "answer";
  }

  return ctx.check(HUMAN_APPROVAL).ok ? "approval" : undefined;
}

/** The stance of an agent's latest review: a request for changes stands until it approves; a comment-only round too. */
function stanceOf(pr: WorkflowPr, handle: string): Standing["stance"] | undefined {
  const verdict = pr.verdicts?.find((v) => v.actor === handle && v.kind === "agent")?.state;
  if (verdict === "changes_requested") {
    return "changes_requested";
  }

  const latest = pr.agentReviews?.find((r) => r.actor === handle)?.state;
  return verdict !== "approved" && latest === "commented" ? "commented" : undefined;
}

/** The agents that reviewed the pull request: those with review rounds, and those with a verdict. */
const reviewersOf = (pr: WorkflowPr): Set<string> =>
  new Set([
    ...(pr.agentReviews ?? []).map((r) => r.actor),
    ...(pr.verdicts ?? []).filter((v) => v.kind === "agent").map((v) => v.actor),
  ]);

/** The team's agents other than the author whose review of the pull request still stands, in the order they reviewed. */
function standingReviews(ctx: PolicyContext, pr: WorkflowPr): Standing[] {
  const teammate = (h: string) => h !== pr.author.person && ctx.options.people.includes(h);
  return [...reviewersOf(pr)].filter(teammate).flatMap((handle) => {
    const stance = stanceOf(pr, handle);
    const rounds = pr.agentReviews?.find((r) => r.actor === handle)?.rounds ?? 1;
    return stance ? [{ handle, stance, rounds }] : [];
  });
}

const STANCE: Record<Standing["stance"], string> = {
  changes_requested: "request for changes",
  commented: "comment-only review",
};

/** What happens after the cap, by the reviewer's standing review. */
const AFTER_CAP: Record<Standing["stance"], string> = {
  changes_requested:
    "Your request for changes stands until you approve, a comment-only review leaves it standing, and only you can lift it: the author's next change wakes you again, whatever the round.",
  commented:
    "After a comment-only review the author's next change does not wake you again; a request for changes does, until you approve.",
};

/** What the round is, past the first: below the cap, at it (the last of a comment-only review), or past it. */
function roundText(r: Standing, max: number): string {
  const n = r.rounds + 1;
  if (n < max) {
    return `this is round ${n} of ${max} (policies.review.max_rounds).`;
  }

  const at =
    n === max
      ? `this is round ${n} of ${max} (policies.review.max_rounds), the last.`
      : `this is round ${n}, past policies.review.max_rounds (${max}), as your request for changes still stands.`;

  return `${at} The human decides what is still in dispute: approve it if nothing blocks any more, or request changes saying only what still blocks it so the human can decide, and say in the review that the rounds reached the cap. ${AFTER_CAP[r.stance]}`;
}

/** Why the reviewer is woken, and what this round is, for its instruction. */
function why(ctx: PolicyContext, r: Standing, cause: Cause, max: number): string {
  if (cause === "approval") {
    return `${ctx.event.actor.id}, a trusted human, approved it while your request for changes still stands, and the code host blocks the merge until you approve. Update your verdict: approve it, or say in a new review what still blocks it so the human can decide.`;
  }

  const moved =
    ctx.event.type === "pr.synchronize"
      ? "New commits were pushed to it"
      : "The author answered on it";

  return `${moved} after your ${STANCE[r.stance]}: ${roundText(r, max)}`;
}

/** The round, for the trace: of the cap, or past it. */
const roundOf = (r: Standing, max: number) =>
  r.rounds < max ? `round ${r.rounds + 1} of ${max}` : `round ${r.rounds + 1}, past ${max}`;

/** The wake of one reviewer, with the instruction rendered for them. */
function wakeReviewer(ctx: PolicyContext, r: Standing, cause: Cause, max: number): Proposal {
  const instruction = ctx.render(ctx.instruction ?? "", { person: r.handle });
  if ("skip" in instruction) {
    return { type: "drop", reason: `the instruction cannot be rendered: ${instruction.skip}` };
  }

  const round = cause === "answer" ? `, ${roundOf(r, max)}` : "";
  const ask = pathAskOf(ctx, ctx.pr!, r.handle);
  const scope = ask?.files ? ` ${pathScope(ask.role, ask.files)}` : "";
  return {
    type: "wake",
    person: r.handle,
    kind: RE_REVIEW_KIND,
    instruction: `${instruction.value} ${why(ctx, r, cause, max)}${scope}`,
    reason: `${ctx.matched}; ${r.handle}'s ${STANCE[r.stance]} still stands${round}`,
  };
}

/**
 * Whether the reviewer is woken: a request for changes always, since only its reviewer can lift it and the code host
 * blocks the merge until then; a comment-only review below the cap (decision 0045).
 */
const wakes = (r: Standing, max: number) => r.stance === "changes_requested" || r.rounds < max;

/**
 * The reviewers the cause wakes: a trusted human's approval wakes each teammate whose request for changes stands; the
 * author's answer wakes each teammate whose request for changes stands, whatever the round, and each whose
 * comment-only review stands, below the cap.
 */
function decide(ctx: PolicyContext): Proposal[] {
  const pr = ctx.pr!;
  const cause = causeOf(ctx);
  if (!cause) {
    return drop("not a push, the author's reply or comment, or a trusted human's approval");
  }

  const max = ctx.options.peerReview?.maxRounds ?? DEFAULT_REVIEW_MAX_ROUNDS;
  const standing = standingReviews(ctx, pr).filter(
    (r) => cause === "answer" || r.stance === "changes_requested",
  );

  const woken = standing.filter((r) => wakes(r, max));
  const capped = standing.filter((r) => !woken.includes(r)).map((r) => r.handle);
  if (woken.length === 0) {
    return drop(
      capped.length > 0
        ? `${capped.join(", ")} reached policies.review.max_rounds (${max}) with a comment-only review: the human decides`
        : `no teammate's ${cause === "approval" ? "request for changes" : "request for changes or comment-only review"} stands on it`,
    );
  }

  return woken.map((r) => wakeReviewer(ctx, r, cause, max));
}

export const policy = definePolicy({
  id: "re_review_to_reviewer",
  summary:
    "A teammate agent's review that still stands on an agent's pull request that moved on wakes that teammate to re-review it (`re_review`): new commits were pushed to it, or the author replied or commented, after the teammate requested changes (whatever the round: only the teammate can lift its request for changes) or only commented (below `policies.review.max_rounds` rounds of its review); or a trusted human approved it while the teammate's request for changes stands, whatever the round. Not after the teammate approved. Any teammate's review counts, not only the peer the office asked. A queued re-review with nothing new since the teammate's latest review is dropped when it would start.",
  on: ["pr.synchronize", "pr.comment", "pr.review_submitted"],
  when: {
    all: [
      AGENT_PR_OPEN,
      { pr_draft: false },
      // The work state raises a push as automation; a bot's comment is automation too, and decides nothing.
      { any: [{ actor_kind: "automation" }, AUTHOR, HUMAN_APPROVAL] },
    ],
  },
  instruction:
    "{{pr.author}}'s pull request #{{pr.number}} ({{pr.title}}) in {{pr.repo}} has moved on since your review. Re-review it as process/peer-review.md says (Re-review) and update your verdict with ost pr review: approve it, or say in a new review what still blocks it. Do not push to its branch or change its code: the author makes the changes.",
  decides:
    "wake each teammate whose review stands (kind `re_review`): after the author's answer, each whose request for changes stands, whatever the round, and each whose comment-only review stands, below `policies.review.max_rounds`; after a trusted human's approval, each whose request for changes stands",
  decide: (_event, ctx) => decide(ctx),
});
