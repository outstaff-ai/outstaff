import type { PrAgentReview, PrVerdict, StaticTicket } from "@outstaff/core";
import { describe, expect, it } from "vitest";
import { runPolicy } from "@outstaff/policy";
import { policy as reReviewToReviewer } from "#/pipeline/policies/re_review_to_reviewer.js";
import {
  ADA,
  event,
  OFFICE,
  judge,
  onPr,
  OPTS,
  prRef,
  prWorld,
  SAM,
  stateOf,
  t,
  traceOf,
  type World,
} from "./support.js";

const MIRA = { kind: "agent" as const, id: "mira" };
const NOOR = { kind: "agent" as const, id: "noor" };

const verdict = (actor: string, state: PrVerdict["state"]): PrVerdict => ({
  actor,
  kind: "agent",
  state,
});

const rounds = (actor: string, state: PrAgentReview["state"], n = 1): PrAgentReview => ({
  actor,
  state,
  rounds: n,
});

/** mira requested changes on sam's pull request, in `n` rounds of her review. */
const miraAsked = (n = 1, o: Parameters<typeof prWorld>[0] = {}) =>
  prWorld({
    verdicts: [verdict("mira", "changes_requested")],
    agentReviews: [rounds("mira", "changes_requested", n)],
    ...o,
  });

// The work state raises a push when it sees a new head commit.
const pushed = onPr("pr.synchronize", { sha: "b2", before: "b1" }, OFFICE);
const replied = onPr("pr.comment", { kind: "review_comment", body: "Fixed in b2." }, SAM);
const humanApproval = onPr("pr.review_submitted", { state: "approved", body: "" }, ADA);
const options = (maxRounds = 3) => ({
  ...OPTS,
  peerReview: { peers: {}, paths: {}, reviewers: [], maxRounds },
});

const reReview = (e: ReturnType<typeof onPr>, world: World, max = 3) =>
  judge("re_review_to_reviewer", e, world, options(max));

/** The proposal the policy made for the event, as the trace has it. */
const proposed = (e: ReturnType<typeof onPr>, world: World, max = 3) =>
  traceOf(e, world, options(max)).policies.find((p) => p.policy === "re_review_to_reviewer")
    ?.proposals;

const WAKE_MIRA = ["wake mira (re_review) on pr acme-example/shop#9"];

describe("re_review_to_reviewer", () => {
  it("the author's push or reply after a teammate's request for changes wakes the teammate to re-review", () => {
    expect(reReview(pushed, miraAsked())).toEqual(WAKE_MIRA);
    expect(reReview(replied, miraAsked())).toEqual(WAKE_MIRA);
    // On the code host, the author's reply in a thread is a comment-only review of its own.
    const ownReview = onPr("pr.review_submitted", { state: "commented", body: "" }, SAM);
    expect(reReview(ownReview, miraAsked())).toEqual(WAKE_MIRA);

    expect(proposed(pushed, miraAsked())).toEqual([
      expect.objectContaining({
        type: "wake",
        person: "mira",
        kind: "re_review",
        instruction: expect.stringMatching(
          /^sam's pull request #9 \(Change 9\) in acme-example\/shop has moved on since your review\..* New commits were pushed to it after your request for changes: this is round 2 of 3 \(policies\.review\.max_rounds\)\.$/,
        ),
        reason: expect.stringContaining("mira's request for changes still stands, round 2 of 3"),
      }),
    ]);
  });

  it("wakes a teammate after its comment-only review too, the loop's round", () => {
    const commented = prWorld({ agentReviews: [rounds("noor", "commented")] });
    expect(reReview(replied, commented)).toEqual([
      "wake noor (re_review) on pr acme-example/shop#9",
    ]);

    expect(proposed(replied, commented)).toEqual([
      expect.objectContaining({
        instruction: expect.stringContaining(
          "The author answered on it after your comment-only review: this is round 2 of 3",
        ),
      }),
    ]);
  });

  it("does not wake a teammate after it approved, whatever it said before", () => {
    const approved = prWorld({
      verdicts: [verdict("mira", "approved")],
      agentReviews: [rounds("mira", "approved", 2)],
    });

    expect(reReview(pushed, approved)).toEqual([
      "drop: no teammate's request for changes or comment-only review stands on it",
    ]);

    // A comment after its approval leaves the approval standing on the code host.
    const commentedAfter = prWorld({
      verdicts: [verdict("mira", "approved")],
      agentReviews: [rounds("mira", "commented", 3)],
    });

    expect(reReview(replied, commentedAfter)).toEqual([
      "drop: no teammate's request for changes or comment-only review stands on it",
    ]);
  });

  it("wakes each teammate whose review stands, not only the peer the office asked", () => {
    const both = prWorld({
      verdicts: [verdict("mira", "changes_requested"), verdict("noor", "approved")],
      agentReviews: [rounds("mira", "changes_requested"), rounds("kofi", "commented", 2)],
    });

    expect(reReview(pushed, both)).toEqual([
      "wake mira (re_review) on pr acme-example/shop#9",
      "wake kofi (re_review) on pr acme-example/shop#9",
    ]);
  });

  it("says when the round is the last one, and stops waking a comment-only review at the cap", () => {
    expect(proposed(pushed, miraAsked(2))).toEqual([
      expect.objectContaining({
        instruction: expect.stringContaining(
          "this is round 3 of 3 (policies.review.max_rounds), the last. The human decides what is still in dispute: approve it if nothing blocks any more, or request changes saying only what still blocks it",
        ),
      }),
    ]);

    const noorCommented = (n: number) =>
      prWorld({ agentReviews: [rounds("noor", "commented", n)] });

    expect(reReview(pushed, noorCommented(3))).toEqual([
      "drop: noor reached policies.review.max_rounds (3) with a comment-only review: the human decides",
    ]);

    expect(reReview(replied, noorCommented(1), 1)).toEqual([
      "drop: noor reached policies.review.max_rounds (1) with a comment-only review: the human decides",
    ]);

    expect(proposed(pushed, noorCommented(2))).toEqual([
      expect.objectContaining({
        instruction: expect.stringContaining(
          "After a comment-only review the author's next change does not wake you again; a request for changes does, until you approve.",
        ),
      }),
    ]);

    expect(reReview(replied, noorCommented(4), 5)).toEqual([
      "wake noor (re_review) on pr acme-example/shop#9",
    ]);
  });

  it("a standing request for changes is re-reviewed whatever the round: only its reviewer can lift it", () => {
    expect(reReview(pushed, miraAsked(3))).toEqual(WAKE_MIRA);
    expect(reReview(replied, miraAsked(1), 1)).toEqual(WAKE_MIRA);
    expect(proposed(pushed, miraAsked(3))).toEqual([
      expect.objectContaining({
        instruction: expect.stringContaining(
          "this is round 4, past policies.review.max_rounds (3), as your request for changes still stands. The human decides",
        ),
        reason: expect.stringContaining("mira's request for changes still stands, round 4, past 3"),
      }),
    ]);

    // A comment-only round after it leaves the request for changes standing: still woken, as in round 3 of #762.
    const commentedLast = miraAsked(3, { agentReviews: [rounds("mira", "commented", 3)] });
    expect(reReview(pushed, commentedLast)).toEqual(WAKE_MIRA);
    expect(proposed(pushed, commentedLast)).toEqual([
      expect.objectContaining({
        instruction: expect.stringContaining(
          "a comment-only review leaves it standing, and only you can lift it: the author's next change wakes you again, whatever the round.",
        ),
      }),
    ]);

    // Beside it, a comment-only review at the cap is not woken.
    const both = miraAsked(3, {
      agentReviews: [rounds("mira", "changes_requested", 3), rounds("noor", "commented", 3)],
    });

    expect(reReview(pushed, both)).toEqual(WAKE_MIRA);
  });

  it("a trusted human's approval over a teammate's standing request for changes wakes it, even after the cap", () => {
    expect(reReview(humanApproval, miraAsked())).toEqual(WAKE_MIRA);
    expect(reReview(humanApproval, miraAsked(3))).toEqual(WAKE_MIRA);
    expect(proposed(humanApproval, miraAsked(3))).toEqual([
      expect.objectContaining({
        instruction: expect.stringContaining(
          "ada-admin, a trusted human, approved it while your request for changes still stands, and the code host blocks the merge until you approve.",
        ),
      }),
    ]);

    // A comment-only review does not block the merge: the approval leaves it be.
    expect(
      reReview(humanApproval, prWorld({ agentReviews: [rounds("noor", "commented")] })),
    ).toEqual(["drop: no teammate's request for changes stands on it"]);
  });

  it("only the author's answer or a trusted human's approval moves the pull request on", () => {
    const humanComment = onPr("pr.comment", { body: "Hm." }, ADA);
    expect(reReview(humanComment, miraAsked())).toMatchObject({ failed: expect.anything() });

    const teammateComment = onPr("pr.comment", { body: "One more thing." }, NOOR);
    expect(reReview(teammateComment, miraAsked())).toMatchObject({ failed: expect.anything() });

    // Mira's own review is her verdict, not the author's answer.
    const own = onPr("pr.review_submitted", { state: "changes_requested", body: "Still." }, MIRA);
    expect(reReview(own, miraAsked())).toMatchObject({ failed: expect.anything() });

    const humanChanges = onPr("pr.review_submitted", { state: "changes_requested" }, ADA);
    expect(reReview(humanChanges, miraAsked())).toMatchObject({ failed: expect.anything() });

    const bot = onPr(
      "pr.comment",
      { body: "Coverage: 98%." },
      { kind: "automation", id: "ci-bot" },
    );

    expect(reReview(bot, miraAsked())).toEqual([
      "drop: not a push, the author's reply or comment, or a trusted human's approval",
    ]);
  });

  it("not for a draft, a closed pull request, a human's pull request, or the author's own review", () => {
    expect(reReview(pushed, miraAsked(1, { draft: true }))).toEqual({
      failed: { pr_draft: false },
    });

    expect(reReview(pushed, miraAsked(1, { state: "closed" }))).toEqual({
      failed: { pr_open: true },
    });

    const samAsked = prWorld({
      verdicts: [verdict("sam", "changes_requested")],
      agentReviews: [rounds("sam", "changes_requested")],
      author: { login: "acme-noor[bot]", kind: "agent", person: "noor" },
    });

    expect(reReview(pushed, samAsked)).toEqual(["wake sam (re_review) on pr acme-example/shop#9"]);

    const selfReviewed = prWorld({ agentReviews: [rounds("sam", "commented")] });
    expect(reReview(pushed, selfReviewed)).toEqual([
      "drop: no teammate's request for changes or comment-only review stands on it",
    ]);
  });
});

describe("re_review_to_reviewer's instruction and defaults", () => {
  const run = (instruction: string | undefined, options = OPTS) =>
    runPolicy(
      { ...reReviewToReviewer, instruction },
      { event: pushed, state: stateOf(miraAsked()), options },
    ).proposals;

  it("drops when a team's instruction cannot be rendered, and takes an empty one", () => {
    expect(run("{{nope}} re-review it")).toEqual([
      expect.objectContaining({
        type: "drop",
        reason: expect.stringMatching(/^the instruction cannot be rendered: /),
      }),
    ]);

    expect(run(undefined)).toEqual([
      expect.objectContaining({ type: "wake", person: "mira", kind: "re_review" }),
    ]);
  });

  it("counts to the default of 3 rounds without peer review options", () => {
    expect(run(reReviewToReviewer.instruction)).toEqual([
      expect.objectContaining({ instruction: expect.stringContaining("round 2 of 3") }),
    ]);
  });
});

describe("a re-review round", () => {
  const backFromReReview = (status: string) =>
    event("agent.handed_back", {
      subject: { pr: prRef(9), ticket: "ACME-9" },
      actor: MIRA,
      data: { status, kind: "re_review", before: { status: "review" } },
    });

  const world = (status: StaticTicket["status"]): World => ({
    ...prWorld({}, status),
    tickets: { "ACME-9": t(status, "sam", { requester: "ada.admin" }) },
  });

  it("changes nothing on the author's ticket and tells no human, however it is handed back", () => {
    for (const status of ["done", "silent", "blocked"]) {
      for (const ticket of ["review", "active"] as const) {
        const decided = traceOf(backFromReReview(status), world(ticket), options()).decisions;
        expect(decided.filter((d) => d.type !== "drop")).toEqual([]);
      }
    }
  });
});
