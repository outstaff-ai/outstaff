import type { PeerReviewOptions, PrVerdict, StaticTicket } from "@outstaff/core";
import { describe, expect, it } from "vitest";
import type { PipelineEvent } from "@outstaff/policy";
import { configurePipeline } from "#/pipeline/configure.js";
import type { PipelineOptions } from "#/pipeline/state.types.js";
import {
  BUILT_IN_POLICIES,
  evaluatePipeline,
  event,
  judge,
  OPTS,
  pr,
  prRef,
  SAM,
  stateOf,
  t,
  type World,
} from "./support.js";

const ID = "notify_human_on_handoff";
const SHOP = "acme-example/shop";
const NOOR = { kind: "agent" as const, id: "noor" };

/** sam and noor develop and mira is the architect; all of them can review the shop. */
const REVIEW: PeerReviewOptions = {
  peers: { developer: ["developer", "architect"], architect: ["architect", "developer"] },
  paths: {},
  reviewers: [
    { handle: "sam", role: "developer", repos: [SHOP] },
    { handle: "noor", role: "developer", repos: [SHOP] },
    { handle: "mira", role: "architect", repos: [SHOP] },
  ],
  maxRounds: 3,
};

const PEERS: PipelineOptions = { ...OPTS, peerReview: REVIEW };

const APPROVED_BY_NOOR: PrVerdict[] = [{ actor: "noor", kind: "agent", state: "approved" }];
const URL9 = "https://github.example/acme-example/shop/pull/9";

/** sam's pull request #9 (and #10, when given) on ACME-1, which Ada asked for, in the status given. */
const world = (
  status: StaticTicket["status"],
  assignee = "sam",
  o: { verdicts?: PrVerdict[]; other?: PrVerdict[] | false } = {},
): World => ({
  tickets: { "ACME-1": t(status, assignee, { requester: "ada.admin" }) },
  prs: [
    pr(9, { url: URL9, head: "a1", ...(o.verdicts ? { verdicts: o.verdicts } : {}) }),
    ...(o.other === undefined ? [] : [pr(10, { head: "b1", verdicts: o.other || [] })]),
  ],
  links: { 9: "ACME-1", 10: "ACME-1" },
});

const notices = (e: Parameters<typeof judge>[1], w: World, options = PEERS) =>
  judge(ID, e, w, options);

const decisions = (e: Parameters<typeof judge>[1], w: World, options = PEERS) =>
  evaluatePipeline(e, stateOf(w), BUILT_IN_POLICIES, options).decisions.filter(
    (d) => d.policy === ID,
  );

const opened = event("pr.opened", { subject: { pr: prRef(9) }, actor: SAM });
const markedReady = event("pr.ready_for_review", {
  subject: { pr: prRef(9) },
  actor: { kind: "automation", id: "workstate" },
});

const handedBack = event("agent.handed_back", {
  subject: { ticket: "ACME-1" },
  actor: SAM,
  data: { status: "done", kind: "assigned", summary: "Added the gift cards." },
});

const review = (state: string, actor: PipelineEvent["actor"] = NOOR, number = 9) =>
  event("pr.review_submitted", {
    subject: { pr: prRef(number) },
    actor,
    data: { state, body: "Approve: 0 must-fix.", url: `${URL9}#pullrequestreview-1` },
  });

/** sam's pull request #9 in review with the human, after `n` rounds of the teammate's request for changes. */
const roundsOf = (actor: string, n: number): World => {
  const w = world("review", "ada.admin", {
    verdicts: [{ actor, kind: "agent", state: "changes_requested" }],
  });

  return {
    ...w,
    prs: [{ ...w.prs![0]!, agentReviews: [{ actor, state: "changes_requested", rounds: n }] }],
  };
};

const HELD =
  "drop: held for ada.admin: a peer reviews acme-example/shop#9 and has not approved it: the notice goes when the peer approves, or reaches policies.review.max_rounds";

describe("the human's notice while a peer reviews an agent's pull request", () => {
  it("waits when the pull request opens, or a draft is marked ready", () => {
    expect(notices(opened, world("active"))).toEqual([HELD]);
    expect(notices(markedReady, world("active"))).toEqual([HELD]);
  });

  it("waits on the author's hand-back as done, and on an agent giving the ticket in review to the human", () => {
    expect(notices(handedBack, world("active"))).toEqual([HELD]);

    const given = event("ticket.assigned", { subject: { ticket: "ACME-1" }, actor: SAM });
    expect(notices(given, world("review", "ada.admin"))).toEqual([HELD]);
  });

  it("waits while a peer reviews another of the ticket's pull requests", () => {
    expect(
      notices(handedBack, world("active", "sam", { verdicts: APPROVED_BY_NOOR, other: [] })),
    ).toEqual([
      "drop: held for ada.admin: a peer reviews acme-example/shop#10 and has not approved it: the notice goes when the peer approves, or reaches policies.review.max_rounds",
    ]);
  });

  it("goes as before without a peer review: off, peers: {}, the role not mapped, or nobody eligible", () => {
    const told = "notify ada.admin in chat, as sam (review) of ACME-1 with acme-example/shop#9";
    const lone: PeerReviewOptions = { ...REVIEW, reviewers: [REVIEW.reviewers[0]!] };
    for (const options of [
      OPTS,
      { ...OPTS, peerReview: { ...REVIEW, peers: {} } },
      { ...OPTS, peerReview: { ...REVIEW, peers: { architect: ["developer"] } } },
      { ...OPTS, peerReview: lone },
    ]) {
      expect(notices(opened, world("active"), options)).toEqual([told]);
      expect(notices(markedReady, world("active"), options)).toEqual([told]);
    }
  });

  it("goes as before once the peer approved, or a human reviewed it already", () => {
    const told = "notify ada.admin in chat, as sam (review) of ACME-1 with acme-example/shop#9";
    expect(notices(handedBack, world("active", "sam", { verdicts: APPROVED_BY_NOOR }))).toEqual([
      told,
    ]);

    const human: PrVerdict[] = [{ actor: "ada-admin", kind: "human", state: "changes_requested" }];
    expect(notices(handedBack, world("active", "sam", { verdicts: human }))).toEqual([told]);
  });

  it("goes once the peer reached policies.review.max_rounds without approving: the human decides", () => {
    const told = "notify ada.admin in chat, as sam (review) of ACME-1 with acme-example/shop#9";
    const rounds = (n: number): World => {
      const w = world("active", "sam", {
        verdicts: [{ actor: "noor", kind: "agent", state: "changes_requested" }],
      });

      return {
        ...w,
        prs: [
          {
            ...w.prs![0]!,
            agentReviews: [{ actor: "noor", state: "changes_requested", rounds: n }],
          },
        ],
      };
    };

    expect(notices(handedBack, rounds(2))).toEqual([HELD]);
    expect(notices(handedBack, rounds(3))).toEqual([told]);
    expect(
      notices(handedBack, rounds(2), { ...PEERS, peerReview: { ...REVIEW, maxRounds: 2 } }),
    ).toEqual([told]);
  });

  it("is never held while ready_to_peer is off", () => {
    const team = (enabled: boolean) =>
      configurePipeline({
        people: [],
        repos: [],
        policies: { merge: {}, review: { peers: { developer: ["developer"] } } },
        pipeline: { policies: { ready_to_peer: { enabled } } },
      } as never).options.peerReview;

    expect(team(true)).toBeDefined();
    expect(team(false)).toBeUndefined();
  });
});

describe("the peer's approval", () => {
  it("sends the held notice to the human the ticket is with: approved by the peer, with the review and what they saw", () => {
    const approved = world("review", "ada.admin", { verdicts: APPROVED_BY_NOOR });
    expect(decisions(review("approved"), approved)).toEqual([
      {
        type: "notify",
        policy: ID,
        as: "sam",
        human: "ada.admin",
        need: "review",
        ticket: "ACME-1",
        prs: [{ ref: "acme-example/shop#9", url: URL9, title: "Change 9" }],
        seen: { human: "ada.admin", prs: { "acme-example/shop#9": "a1" } },
        peer: { outcome: "approved", by: ["noor"], url: `${URL9}#pullrequestreview-1` },
      },
    ]);

    expect(notices(review("approved"), approved)).toEqual([
      "notify ada.admin in chat, as sam (review, approved by peer noor) of ACME-1 with acme-example/shop#9",
    ]);
  });

  it("goes to the requester while the ticket is still the author's", () => {
    expect(
      notices(review("approved"), world("active", "sam", { verdicts: APPROVED_BY_NOOR })),
    ).toEqual([
      "notify ada.admin in chat, as sam (review, approved by peer noor) of ACME-1 with acme-example/shop#9",
    ]);
  });

  it("keeps it held while a peer still reviews another pull request of the ticket", () => {
    const one = world("review", "ada.admin", { verdicts: APPROVED_BY_NOOR, other: [] });
    expect(notices(review("approved"), one)).toEqual([
      "drop: still held for ada.admin: a peer reviews acme-example/shop#10 and has not approved it: the notice goes when the peer approves, or reaches policies.review.max_rounds",
    ]);
  });

  it("tells no one of the author's own review or a human's approval", () => {
    const w = world("review", "ada.admin");
    for (const e of [
      review("approved", SAM),
      review("approved", { kind: "human", id: "ada-admin" }),
    ]) {
      expect(notices(e, w)).toMatchObject({ failed: {} });
    }
  });

  it("tells no one of a peer's request for changes or comment below the cap, nor of a reply in a thread", () => {
    const below =
      "drop: noor's review did not reach policies.review.max_rounds on a review asked of it: a peer review ends on its approval or at the cap";

    expect(notices(review("changes_requested"), roundsOf("noor", 2))).toEqual([below]);
    expect(notices(review("commented"), roundsOf("noor", 2))).toEqual([below]);
    const reply = event("pr.review_submitted", {
      subject: { pr: prRef(9) },
      actor: NOOR,
      data: { state: "commented", body: "" },
    });

    expect(notices(reply, roundsOf("noor", 3))).toEqual([below]);
    // No round of noor's known yet: none of its own, or none at all.
    expect(notices(review("changes_requested"), roundsOf("mira", 3))).toEqual([below]);
    expect(notices(review("changes_requested"), world("review", "ada.admin"))).toEqual([below]);
    // Past the cap, its request for changes is re-reviewed; only its approval tells the human again.
    expect(notices(review("changes_requested"), roundsOf("noor", 4))).toEqual([below]);
  });

  it("tells no one when no notice waited for a peer", () => {
    const w = world("review", "ada.admin", { verdicts: APPROVED_BY_NOOR });
    expect(notices(review("approved"), w, OPTS)).toEqual([
      "drop: no notice waited for a peer: peer review is off",
    ]);
  });

  it("goes for a pull request without a ticket to the team's fallback human, and without a link when the host gave none", () => {
    const loose: World = { prs: [pr(11, { verdicts: APPROVED_BY_NOOR })] };
    const bare = event("pr.review_submitted", {
      subject: { pr: prRef(11) },
      actor: NOOR,
      data: { state: "approved", body: "Approve: 0 must-fix." },
    });

    expect(decisions(bare, loose)).toEqual([
      expect.objectContaining({
        type: "notify",
        human: "ada.admin",
        prs: [{ ref: "acme-example/shop#11", title: "Change 11" }],
        peer: { outcome: "approved", by: ["noor"] },
      }),
    ]);

    const { fallbackRequester: _none, ...noFallback } = PEERS;
    expect(notices(bare, loose, noFallback)).toEqual(["drop: no human to review it"]);
  });
});

describe("the peer's round that reaches the cap", () => {
  it("sends the held notice: the peer review reached its cap, and the human decides", () => {
    expect(decisions(review("changes_requested"), roundsOf("noor", 3))).toEqual([
      expect.objectContaining({
        type: "notify",
        as: "sam",
        human: "ada.admin",
        need: "review",
        ticket: "ACME-1",
        peer: { outcome: "capped", by: "noor", rounds: 3 },
      }),
    ]);

    expect(notices(review("commented"), roundsOf("noor", 3))).toEqual([
      "notify ada.admin in chat, as sam (review, peer review by noor capped after 3 rounds) of ACME-1 with acme-example/shop#9",
    ]);
  });

  it("tells no one with peer review off", () => {
    expect(notices(review("changes_requested"), roundsOf("noor", 3), OPTS)).toEqual([
      "drop: noor's review did not reach policies.review.max_rounds on a review asked of it: a peer review ends on its approval or at the cap",
    ]);
  });
});

describe("a hand-back that gives the human more tickets", () => {
  it("holds the notice of each one whose pull request a peer reviews", () => {
    const w: World = {
      tickets: {
        "ACME-1": t("active", "sam", { requester: "ada.admin" }),
        "ACME-4": t("active", "sam"),
      },
      prs: [pr(9, { head: "a1", verdicts: APPROVED_BY_NOOR }), pr(12, { head: "c1" })],
      links: { 9: "ACME-1", 12: "ACME-4" },
    };

    const back = event("agent.handed_back", {
      subject: { ticket: "ACME-1" },
      actor: SAM,
      data: { status: "done", kind: "assigned", summary: "Done.", opened: ["ACME-4"] },
    });

    expect(notices(back, w)).toEqual([
      "notify ada.admin in chat, as sam (review) of ACME-1 with acme-example/shop#9",
      "drop: held for ada.admin: a peer reviews acme-example/shop#12 and has not approved it: the notice goes when the peer approves, or reaches policies.review.max_rounds",
    ]);
  });
});
