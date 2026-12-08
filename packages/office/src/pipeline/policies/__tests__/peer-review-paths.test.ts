import type { PeerReviewOptions, PrAgentReview, PrVerdict } from "@outstaff/core";
import { describe, expect, it } from "vitest";
import type { PipelineEvent } from "@outstaff/policy";
import type { PipelineOptions } from "#/pipeline/state.types.js";
import {
  evaluatePipeline,
  BUILT_IN_POLICIES,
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

const SHOP = "acme-example/shop";

/** sam and noor develop, mira is the architect and kofi does devops; the deployment files get a devops review. */
const REVIEW: PeerReviewOptions = {
  peers: { developer: ["developer", "architect"], devops: ["devops", "architect"] },
  paths: { "infra/**": ["devops"], "charts/**": ["devops"], "**/*.sql": ["architect"] },
  reviewers: [
    { handle: "sam", role: "developer", repos: [SHOP] },
    { handle: "noor", role: "developer", repos: [SHOP] },
    { handle: "mira", role: "architect", repos: [SHOP] },
    { handle: "kofi", role: "devops", repos: [SHOP] },
  ],
  maxRounds: 3,
};

const PEERS: PipelineOptions = { ...OPTS, peerReview: REVIEW };
const FILES = ["src/api/cards.ts", "infra/k8s/deploy.yaml", "charts/shop/values.yaml"];
const NOOR = { kind: "agent" as const, id: "noor" };
const KOFI = { kind: "agent" as const, id: "kofi" };

const approved = (actor: string): PrVerdict => ({ actor, kind: "agent", state: "approved" });

/** sam's pull request #9 on ACME-1, which Ada asked for, changing `files`. */
const world = (
  o: { files?: string[]; verdicts?: PrVerdict[]; agentReviews?: PrAgentReview[] } = {},
): World => ({
  tickets: { "ACME-1": t("review", "ada.admin", { requester: "ada.admin" }) },
  prs: [pr(9, { head: "a1", files: FILES, ...o })],
  links: { 9: "ACME-1" },
});

const opened = event("pr.opened", { subject: { pr: prRef(9) }, actor: SAM });
const pushed = (filesBefore?: string[]) =>
  event("pr.synchronize", {
    subject: { pr: prRef(9) },
    actor: { kind: "automation", id: "workstate" },
    data: { sha: "a2", before: "a1", ...(filesBefore ? { filesBefore } : {}) },
  });

const review = (actor: PipelineEvent["actor"], state = "approved") =>
  event("pr.review_submitted", {
    subject: { pr: prRef(9) },
    actor,
    data: { state, body: "Approve: 0 must-fix.", url: `https://r/${actor.id}` },
  });

const proposals = (id: string, e: PipelineEvent, w: World, options = PEERS) =>
  evaluatePipeline(e, stateOf(w), BUILT_IN_POLICIES, options).policies.find((p) => p.policy === id)
    ?.proposals ?? [];

describe("ready_to_peer, by path", () => {
  it("wakes the peer by the author's role and a peer of each role whose paths it changes, once per role", () => {
    expect(judge("ready_to_peer", opened, world(), PEERS)).toEqual([
      "wake noor (review) on pr acme-example/shop#9",
      "wake kofi (review) on pr acme-example/shop#9",
    ]);

    const [, kofi] = proposals("ready_to_peer", opened, world());
    expect(kofi).toMatchObject({
      person: "kofi",
      instruction: expect.stringContaining(
        "You are asked as its devops reviewer, for the files it changes under the paths policies.review.paths gives your role: infra/k8s/deploy.yaml, charts/shop/values.yaml. Review those files only and give your verdict on them; leave the rest to its other reviewers.",
      ),
      reason: expect.stringContaining(
        "kofi is the least busy devops who can review sam's pull request of the paths it changes (policies.review.paths)",
      ),
    });

    expect(proposals("ready_to_peer", opened, world())[0]).toMatchObject({
      person: "noor",
      instruction: expect.not.stringContaining("policies.review.paths"),
    });
  });

  it("lists at most 20 of the files it asks about", () => {
    const many = Array.from({ length: 22 }, (_, i) => `infra/f${i}.yaml`);
    const [, kofi] = proposals("ready_to_peer", opened, world({ files: many }));
    expect(kofi).toMatchObject({
      instruction: expect.stringContaining("infra/f19.yaml, and 2 more. Review those files only"),
    });
  });

  it("asks no one by path for a role that is the peer's, or that has nobody eligible", () => {
    const lone = { ...REVIEW, reviewers: REVIEW.reviewers.filter((r) => r.handle !== "noor") };
    const sql = world({ files: ["db/001_cards.sql"] });
    // sam is the only developer: mira reviews it by role, and the migration needs no second architect.
    expect(judge("ready_to_peer", opened, sql, { ...PEERS, peerReview: lone })).toEqual([
      "wake mira (review) on pr acme-example/shop#9",
    ]);

    const noOps = { ...REVIEW, reviewers: REVIEW.reviewers.filter((r) => r.handle !== "kofi") };
    expect(judge("ready_to_peer", opened, world(), { ...PEERS, peerReview: noOps })).toEqual([
      "wake noor (review) on pr acme-example/shop#9",
    ]);
  });

  it("asks by path even when no role reviews the author's", () => {
    const pathsOnly = { ...REVIEW, peers: {} };
    expect(judge("ready_to_peer", opened, world(), { ...PEERS, peerReview: pathsOnly })).toEqual([
      "wake kofi (review) on pr acme-example/shop#9",
    ]);
  });

  it("wakes a role on a push that first changes its paths, and only then", () => {
    const run = (w: World, before?: string[]) => judge("ready_to_peer", pushed(before), w, PEERS);
    expect(run(world(), ["src/api/cards.ts"])).toEqual([
      "wake kofi (review) on pr acme-example/shop#9",
    ]);

    expect(run(world(), ["src/api/cards.ts", "infra/k8s/deploy.yaml"])).toEqual([
      "drop: the push changes no path of a role not asked to review it yet",
    ]);

    const reviewed = world({ agentReviews: [{ actor: "kofi", state: "commented", rounds: 1 }] });
    expect(run(reviewed, [])).toEqual([
      "drop: the push changes no path of a role not asked to review it yet",
    ]);

    expect(run(world())).toEqual([
      "drop: a push with no changed paths known before it asks no review by path",
    ]);

    expect(judge("ready_to_peer", pushed([]), world(), OPTS)).toEqual([
      "drop: peer review is not configured",
    ]);

    const noPaths = { ...PEERS, peerReview: { ...REVIEW, paths: {} } };
    expect(judge("ready_to_peer", pushed([]), world(), noPaths)).toEqual([
      "drop: a push asks no other review: policies.review.paths names no paths",
    ]);
  });
});

describe("the human's notice, with a review by path", () => {
  const ID = "notify_human_on_handoff";

  it("waits for each role asked: the peer's approval alone does not send it, nor the path reviewer's", () => {
    expect(judge(ID, review(NOOR), world({ verdicts: [approved("noor")] }), PEERS)).toEqual([
      "drop: still held for ada.admin: a peer reviews acme-example/shop#9 (devops, by the paths it changes) and has not approved it: the notice goes when each peer approves, or reaches policies.review.max_rounds",
    ]);

    const changes: PrVerdict = { actor: "noor", kind: "agent", state: "changes_requested" };
    expect(
      judge(ID, review(KOFI), world({ verdicts: [changes, approved("kofi")] }), PEERS),
    ).toEqual([
      "drop: still held for ada.admin: a peer reviews acme-example/shop#9 and has not approved it: the notice goes when each peer approves, or reaches policies.review.max_rounds",
    ]);
  });

  it("goes on the last approval, naming each peer who approved, the last one's review linked", () => {
    const both = world({ verdicts: [approved("kofi"), approved("noor")] });
    expect(proposals(ID, review(NOOR), both)).toEqual([
      expect.objectContaining({
        type: "notify",
        human: "ada.admin",
        peer: { outcome: "approved", by: ["kofi", "noor"], url: "https://r/noor" },
      }),
    ]);
  });

  it("counts an approval by an agent who reviews no role for the review by the author's role only", () => {
    const leo = world({ verdicts: [approved("leo")] });
    expect(judge(ID, review({ kind: "agent", id: "leo" }), leo, PEERS)).toEqual([
      "drop: still held for ada.admin: a peer reviews acme-example/shop#9 (devops, by the paths it changes) and has not approved it: the notice goes when each peer approves, or reaches policies.review.max_rounds",
    ]);
  });

  it("tells no one on an approval when no review was asked: no role reviews the author's, and no path matches", () => {
    const none = { ...PEERS, peerReview: { ...REVIEW, peers: {}, paths: {} } };
    expect(judge(ID, review(NOOR), world({ verdicts: [approved("noor")] }), none)).toEqual([
      "drop: no notice waited for a peer: policies.review.peers names no reviewers for developer",
    ]);
  });

  it("does not wait for a role asked by path that reached policies.review.max_rounds", () => {
    const capped = world({
      verdicts: [approved("noor")],
      agentReviews: [{ actor: "kofi", state: "changes_requested", rounds: 3 }],
    });

    expect(proposals(ID, review(NOOR), capped)).toEqual([
      expect.objectContaining({
        peer: { outcome: "approved", by: ["noor"], url: "https://r/noor" },
      }),
    ]);
  });
});

describe("re_review_to_reviewer, by path", () => {
  it("keeps the path reviewer's re-review to its files", () => {
    const standing = world({
      verdicts: [{ actor: "kofi", kind: "agent", state: "changes_requested" }],
      agentReviews: [{ actor: "kofi", state: "changes_requested", rounds: 1 }],
    });

    expect(proposals("re_review_to_reviewer", pushed(FILES), standing)).toEqual([
      expect.objectContaining({
        person: "kofi",
        instruction: expect.stringMatching(
          /round 2 of 3 \(policies\.review\.max_rounds\)\. You are asked as its devops reviewer, for the files .*: infra\/k8s\/deploy\.yaml, charts\/shop\/values\.yaml\./,
        ),
      }),
    ]);
  });
});
