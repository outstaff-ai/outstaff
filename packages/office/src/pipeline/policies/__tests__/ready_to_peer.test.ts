import type { PeerReviewOptions, StaticTicket } from "@outstaff/core";
import { describe, expect, it } from "vitest";
import { runPolicy } from "@outstaff/policy";
import { configurePipeline } from "#/pipeline/configure.js";
import { policy as readyToPeer } from "#/pipeline/policies/ready_to_peer.js";
import {
  event,
  HUMAN_AUTHOR,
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

const SHOP = "acme-example/shop";

/** sam and noor develop, mira is the architect and kofi does devops; all of them can review the shop. */
const REVIEW: PeerReviewOptions = {
  maxRounds: 3,
  peers: {
    developer: ["developer", "architect"],
    devops: ["devops", "architect"],
    architect: ["architect", "developer"],
  },
  reviewers: [
    { handle: "sam", role: "developer", repos: [SHOP] },
    { handle: "mira", role: "architect", repos: [SHOP] },
    { handle: "noor", role: "developer", repos: [SHOP] },
    { handle: "kofi", role: "devops", repos: [SHOP] },
  ],
};

const options = (review: PeerReviewOptions | undefined = REVIEW) => ({
  ...OPTS,
  ...(review ? { peerReview: review } : {}),
});

const without = (...handles: string[]): PeerReviewOptions => ({
  ...REVIEW,
  reviewers: REVIEW.reviewers.filter((r) => !handles.includes(r.handle)),
});

const opened = onPr("pr.opened", {}, SAM);
const ready = onPr("pr.ready_for_review", {}, { kind: "automation", id: "workstate" });

const peerOf = (world: World = prWorld(), review?: PeerReviewOptions, event = opened) =>
  judge("ready_to_peer", event, world, options(review));

/** What the policy proposed, with why, as the trace has it. */
const proposed = (world: World, review: PeerReviewOptions, event = opened) =>
  traceOf(event, world, options(review)).policies.find((p) => p.policy === "ready_to_peer")
    ?.proposals[0];

describe("ready_to_peer", () => {
  it("wakes another developer to review a developer's pull request opened for review", () => {
    expect(peerOf()).toEqual(["wake noor (review) on pr acme-example/shop#9"]);

    expect(proposed(prWorld(), REVIEW)).toMatchObject({
      type: "wake",
      person: "noor",
      kind: "review",
      instruction: expect.stringMatching(
        /^sam's pull request #9 \(Change 9\) in acme-example\/shop is ready for review, and you are its peer reviewer\./,
      ),
      reason: expect.stringContaining(
        "noor is the least busy developer who can review sam's pull request",
      ),
    });
  });

  it("wakes the peer when a draft is marked ready", () => {
    expect(peerOf(prWorld(), REVIEW, ready)).toEqual([
      "wake noor (review) on pr acme-example/shop#9",
    ]);
  });

  it("picks the least busy of the role, ties in team order", () => {
    const busyNoor = { ...prWorld(), load: { noor: 2 } };
    const team = without("mira");
    const more: PeerReviewOptions = {
      ...team,
      reviewers: [...team.reviewers, { handle: "leo", role: "developer", repos: [SHOP] }],
    };

    expect(peerOf(busyNoor, more)).toEqual(["wake leo (review) on pr acme-example/shop#9"]);
    expect(peerOf(prWorld(), more)).toEqual(["wake noor (review) on pr acme-example/shop#9"]);
  });

  it("goes to the next role when the first has nobody eligible: a lone developer gets the architect", () => {
    expect(peerOf(prWorld(), without("noor"))).toEqual([
      "wake mira (review) on pr acme-example/shop#9",
    ]);
  });

  it("leaves out whoever cannot review the repository, or has no vcs identity", () => {
    const elsewhere: PeerReviewOptions = {
      ...REVIEW,
      reviewers: REVIEW.reviewers.map((r) =>
        r.handle === "noor" ? { ...r, repos: ["acme-example/ops"] } : r,
      ),
    };

    expect(peerOf(prWorld(), elsewhere)).toEqual(["wake mira (review) on pr acme-example/shop#9"]);
  });

  it("reviews an architect's pull request by another architect, else a developer", () => {
    const world = prWorld({ author: { login: "acme-mira[bot]", kind: "agent", person: "mira" } });
    const byMira = onPr("pr.opened", {}, { kind: "agent", id: "mira" });
    expect(peerOf(world, REVIEW, byMira)).toEqual(["wake sam (review) on pr acme-example/shop#9"]);
  });

  it("with nobody eligible, wakes no one and says why", () => {
    const alone = without("noor", "mira");
    expect(peerOf(prWorld(), alone)).toEqual([
      "drop: no one can review it: no agent of developer, architect other than sam has a grant on acme-example/shop and an identities.vcs",
    ]);

    expect(proposed(prWorld(), alone)).toEqual({
      type: "drop",
      reason:
        "no one can review it: no agent of developer, architect other than sam has a grant on acme-example/shop and an identities.vcs",
    });
  });

  it("a role with no entry gets no peer review", () => {
    const devOnly: PeerReviewOptions = { ...REVIEW, peers: { devops: ["devops"] } };
    expect(peerOf(prWorld(), devOnly)).toEqual([
      "drop: policies.review.peers names no reviewers for developer",
    ]);

    expect(proposed(prWorld(), devOnly)).toEqual({
      type: "drop",
      reason: "policies.review.peers names no reviewers for developer",
    });
  });

  it("skips a draft, a closed pull request, and humans' and bots' pull requests", () => {
    expect(peerOf(prWorld({ draft: true }))).toEqual({ failed: { not: { pr_draft: true } } });
    expect(peerOf(prWorld({ state: "merged" }))).toEqual({ failed: { pr_open: true } });
    expect(peerOf(prWorld({ author: HUMAN_AUTHOR }))).toEqual({
      failed: { pr_author_kind: "agent" },
    });

    const bot = { login: "dependabot[bot]", kind: "bot" as const };
    expect(peerOf(prWorld({ author: bot }))).toEqual({ failed: { pr_author_kind: "agent" } });
  });

  it("drops when peer review is not configured, or the author is not known for it", () => {
    expect(judge("ready_to_peer", opened, prWorld(), OPTS)).toEqual([
      "drop: peer review is not configured",
    ]);

    expect(peerOf(prWorld(), without("sam"))).toEqual([
      "drop: sam has no identities.vcs, so its role is not known for peer review",
    ]);

    const nameless = prWorld({ author: { login: "acme-x[bot]", kind: "agent" } });
    expect(peerOf(nameless)).toEqual(["drop: the pull request has no agent author"]);
  });

  it("says so when the instruction cannot be rendered, and wakes with none when it has none", () => {
    const run = (instruction: string | undefined) =>
      runPolicy(
        { ...readyToPeer, instruction },
        { event: opened, state: stateOf(prWorld()), options: options() },
      ).proposals;

    expect(run("{{nope}} review it")).toEqual([
      expect.objectContaining({
        type: "drop",
        reason: expect.stringMatching(/^the instruction cannot be rendered: /),
      }),
    ]);

    expect(run(undefined)).toEqual([
      expect.objectContaining({ type: "wake", person: "noor", instruction: "" }),
    ]);
  });

  it("is off with policies.review.peers: {}", () => {
    const team = (peers: Record<string, string[]>) => ({
      people: [],
      repos: [],
      policies: { merge: {}, review: { peers } },
    });

    const on = (peers: Record<string, string[]>) =>
      configurePipeline(team(peers) as never).policies.find((p) => p.id === "ready_to_peer")
        ?.enabled;

    expect(on({})).toBe(false);
    expect(on({ developer: ["developer"] })).toBe(true);
  });
});

describe("a peer's review round", () => {
  const NOOR = { kind: "agent" as const, id: "noor" };
  const backFromReview = (status: string, data: Record<string, unknown> = {}) =>
    event("agent.handed_back", {
      subject: { pr: prRef(9), ticket: "ACME-9" },
      actor: NOOR,
      data: { status, kind: "review", ...data },
    });

  const world = (status: StaticTicket["status"], assignee = "sam"): World => ({
    ...prWorld({}, status),
    tickets: { "ACME-9": t(status, assignee, { requester: "ada.admin" }) },
  });

  it("changes nothing on the author's ticket and tells no human, however it is handed back", () => {
    const before = { status: "review", assignee: { kind: "human", id: "ada.admin" } };
    const decided = (status: string, ticket: StaticTicket["status"], assignee = "sam") =>
      traceOf(
        backFromReview(status, { before }),
        world(ticket, assignee),
        options(),
      ).decisions.filter((d) => d.type !== "drop");

    // The author handed back: the ticket is in review with the requester while the peer reviews.
    expect(decided("done", "review", "ada.admin")).toEqual([]);
    expect(decided("done", "active")).toEqual([]);
    expect(decided("silent", "active")).toEqual([]);
    expect(decided("blocked", "active")).toEqual([]);
  });

  it("the author's own hand-back still moves its ticket", () => {
    const back = event("agent.handed_back", {
      subject: { ticket: "ACME-9" },
      actor: SAM,
      data: { status: "done", kind: "assigned" },
    });

    expect(judge("hand_back_done", back, world("active"), options())).toEqual([
      "act for sam: move ACME-9 to review, assign ACME-9 to human ada.admin",
    ]);
  });
});
