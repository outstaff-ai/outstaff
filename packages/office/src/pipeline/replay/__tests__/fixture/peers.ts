import type { ReplayScenario, ReplayWorld } from "#/pipeline/replay/replay.types.js";
import { approved, at, ev, pr, ticket } from "./build.js";

const draft = pr(70, "Gift cards", { by: "sam", head: "sam/acme-150", draft: true });
const ready = { ...draft, draft: false };
const schema = pr(71, "Order schema v2", { by: "mira", head: "mira/acme-151" });
const banner = pr(72, "Holiday banner", { by: "grace-lead", head: "holiday-banner" });
const links = { 70: "ACME-150", 71: "ACME-151", 72: "ACME-152" };

const world = (
  prs: NonNullable<ReplayWorld["prs"]>,
  load: Record<string, number> = {},
): ReplayWorld => ({
  tickets: {
    "ACME-150": ticket("active", "sam"),
    "ACME-151": ticket("active", "mira"),
    "ACME-152": ticket("active", "sam"),
  },
  prs,
  links,
  load,
});

/** Noor's latest verdict on the gift cards. */
const verdict = (state: "approved" | "changes_requested") => ({
  ...ready,
  verdicts: [{ actor: "noor", kind: "agent" as const, state }],
});

/** The gift cards' ticket with the human after sam's hand-back, the schema still mira's. */
const withAda = (prs: NonNullable<ReplayWorld["prs"]>): ReplayWorld => ({
  ...world(prs),
  tickets: { ...world(prs).tickets, "ACME-150": ticket("review", "ada.admin") },
});

export const peerReview: ReplayScenario = {
  title:
    "Peers review agents' pull requests once they are ready, and the human is told on the peer's approval",
  steps: [
    {
      event: ev("s15-draft", "pr.opened", "sam", { pr: 70 }, at(600), { title: "Gift cards" }),
      world: world([draft]),
    },
    {
      // The work state raises it when it sees the draft ready.
      event: ev("s15-ready", "pr.ready_for_review", "office", { pr: 70 }, at(630)),
      world: world([ready]),
    },
    {
      // The architect's pull request: no other architect, so a developer, the least busy one.
      event: ev("s15-architect", "pr.opened", "mira", { pr: 71 }, at(640), {
        title: "Order schema v2",
      }),
      world: world([ready, schema], { sam: 2, noor: 1 }),
    },
    {
      event: ev("s15-peer-review", "pr.review_submitted", "noor", { pr: 70 }, at(660), {
        state: "changes_requested",
        body: "Must-fix 1: the balance can go negative.",
      }),
      world: world([ready, schema]),
    },
    {
      event: ev(
        "s15-review-handed-back",
        "agent.handed_back",
        "noor",
        { pr: 70, ticket: "ACME-150" },
        at(661),
        { kind: "review", status: "done", workItem: "item-70-review" },
      ),
      world: world([ready, schema]),
    },
    {
      // sam addressed the review and hands back: the ticket goes to Ada, the notice waits for noor.
      event: ev(
        "s15-author-handed-back",
        "agent.handed_back",
        "sam",
        { pr: 70, ticket: "ACME-150" },
        at(665),
        { kind: "review_feedback", status: "done", workItem: "item-70-feedback" },
      ),
      world: world([verdict("changes_requested"), schema]),
    },
    {
      event: ev("s15-peer-approves", "pr.review_submitted", "noor", { pr: 70 }, at(668), {
        state: "approved",
        body: "Approve: 0 must-fix.",
        url: "https://github.com/acme-example/shop/pull/70#pullrequestreview-2",
      }),
      world: withAda([verdict("approved"), schema]),
    },
    {
      event: ev("s15-human", "pr.opened", "grace-lead", { pr: 72 }, at(670), {
        title: "Holiday banner",
      }),
      world: withAda([verdict("approved"), schema, banner]),
    },
  ],
};

/** noor's review of sam's pull request: its verdict and its rounds, as the work state keeps them. */
const reviewed = (state: "changes_requested" | "approved", rounds: number, human = false) =>
  pr(70, "Gift cards", {
    by: "sam",
    head: "sam/acme-150",
    verdicts: [...(human ? [approved()] : []), { actor: "noor", kind: "agent", state }],
    agentReviews: [{ actor: "noor", state, rounds }],
  });

const asked = (rounds: number, human = false) =>
  world([reviewed("changes_requested", rounds, human), schema]);

export const reReview: ReplayScenario = {
  title:
    "The author's answer wakes the peer again; at the loop's cap the human is told, and a standing request for changes is still re-reviewed",
  steps: [
    {
      event: ev("s16-push", "pr.synchronize", "office", { pr: 70 }, at(700), {
        sha: "c2",
        before: "c1",
      }),
      world: asked(1),
    },
    {
      // The reply folds into the re-review the push queued.
      event: ev("s16-reply", "pr.comment", "sam", { pr: 70 }, at(700, 20), {
        kind: "review_comment",
        body: "Fixed in c2: the balance cannot go negative now.",
      }),
      world: asked(1),
    },
    {
      event: ev(
        "s16-re-review-handed-back",
        "agent.handed_back",
        "noor",
        { pr: 70, ticket: "ACME-150" },
        at(705),
        { kind: "re_review", status: "done", workItem: "item-70-re-review" },
      ),
      world: asked(1),
    },
    {
      event: ev("s16-round-2", "pr.review_submitted", "noor", { pr: 70 }, at(706), {
        state: "changes_requested",
        body: "Must-fix 1: a test for the refund path.",
      }),
      world: asked(2),
    },
    {
      // The wake says it is the last round.
      event: ev("s16-push-2", "pr.synchronize", "office", { pr: 70 }, at(720), {
        sha: "c3",
        before: "c2",
      }),
      world: asked(2),
    },
    {
      // The round that reaches the cap without an approval tells the human, who decides.
      event: ev("s16-round-3", "pr.review_submitted", "noor", { pr: 70 }, at(726), {
        state: "changes_requested",
        body: "Last round: must-fix 1 still stands; the human decides.",
      }),
      world: asked(3),
    },
    {
      // Past the cap: noor's request for changes still stands, and only noor can lift it, so the push wakes noor.
      event: ev("s16-push-3", "pr.synchronize", "office", { pr: 70 }, at(740), {
        sha: "c4",
        before: "c3",
      }),
      world: asked(3),
    },
    {
      // A trusted human approves over noor's request for changes: the code host still blocks the merge on it.
      event: ev("s16-human-approves", "pr.review_submitted", "ada-admin", { pr: 70 }, at(750), {
        state: "approved",
        body: "",
      }),
      world: asked(3, true),
    },
    {
      event: ev("s16-noor-approves", "pr.review_submitted", "noor", { pr: 70 }, at(756), {
        state: "approved",
        body: "",
      }),
      world: world([reviewed("approved", 4, true), schema]),
    },
  ],
};
