import type { ReviewThread } from "@outstaff/core";
import { describe, expect, it } from "vitest";
import { deskHarness, notice, PR9 } from "./support.js";

const REVIEW = "https://github.example/acme/shop/pull/9#pullrequestreview-1";
const APPROVED = notice({ prs: [PR9], peer: { outcome: "approved", by: ["noor"], url: REVIEW } });
const ON_PR = { type: "pr", ref: "acme/shop#9" };

const thread = (id: string, body: string, resolved = false): ReviewThread => ({
  id,
  resolved,
  path: "src/cards.ts",
  line: 3,
  comments: [{ id: `c${id}`, author: "acme-noor[bot]", kind: "agent", body, at: "" }],
});

const THREADS = [
  thread("1", "Suggestion: name it giftCardBalance.\nIt reads better."),
  thread("2", "Must-fix: guard the negative balance.", true),
];

describe("a notice that waited for a peer's review", () => {
  it("says the peer approved it, links the review, and lists the review threads still open", async () => {
    const h = deskHarness({ threads: THREADS });
    h.pr({});
    await h.desk.add(APPROVED, "e:approved");
    await h.pass(31_000);
    expect(h.bodies()).toEqual([
      [
        [
          `U0ADA: Approved by noor, its peer reviewer ([review](${REVIEW})).`,
          "Suggestions still open:",
          "- [Suggestion: name it giftCardBalance.](https://github.example/acme/shop/pull/9#thread-1)",
          "Ready for your review: pull request [acme/shop#9](https://github.example/acme/shop/pull/9), for [ACME-1](https://tracker.example/ACME-1) Add a greeting",
        ].join("\n"),
      ],
    ]);
  });

  it("goes with the author's hand-back of the round the review woke, as one message", async () => {
    const h = deskHarness({ threads: [] });
    h.pr({});
    h.rounds.add("sam/ACME-1");
    await h.desk.add(APPROVED, "e:approved");
    await h.desk.add(notice({ prs: [PR9], text: "Answered noor's review." }), "e:back");
    h.rounds.delete("sam/ACME-1");
    await h.pass(31_000);
    expect(h.bodies()).toEqual([
      [
        [
          "U0ADA: Answered noor's review.",
          `Approved by noor, its peer reviewer ([review](${REVIEW})).`,
          "Ready for your review: pull request [acme/shop#9](https://github.example/acme/shop/pull/9), for [ACME-1](https://tracker.example/ACME-1) Add a greeting",
        ].join("\n"),
      ],
    ]);
  });

  it("is not superseded by the author's round the review queued: it is news of its own", async () => {
    const h = deskHarness({ threads: [] });
    h.pr({});
    await h.desk.add(APPROVED, "e:approved");
    h.item({ id: "w2", kind: "review_feedback", status: "queued", subject: ON_PR });
    await h.pass(31_000);
    expect(h.sent).toHaveLength(1);
    expect(h.bodies()[0]![0]).toMatch(/^U0ADA: Approved by noor, its peer reviewer/);
  });

  it("goes without the threads when the code host cannot be read", async () => {
    const h = deskHarness({
      threads: () => {
        throw new Error("host down");
      },
    });

    h.pr({});
    await h.desk.add(APPROVED, "e:approved");
    await h.pass(31_000);
    expect(h.bodies()[0]![0]).toMatch(
      /^U0ADA: Approved by noor, its peer reviewer \(\[review\]\([^)]+\)\)\.\nReady for your review: /,
    );

    expect(h.logged).toContain("notify: could not read the open review threads");
  });

  it("goes without threads from a code host that cannot list them", async () => {
    const h = deskHarness({ rules: { branch: "main", requiredChecks: [] } as never });
    h.pr({});
    await h.desk.add(APPROVED, "e:approved");
    await h.pass(31_000);
    expect(h.bodies()[0]![0]).toMatch(
      /^U0ADA: Approved by noor, its peer reviewer \(\[review\]\([^)]+\)\)\.\nReady/,
    );
  });
});
