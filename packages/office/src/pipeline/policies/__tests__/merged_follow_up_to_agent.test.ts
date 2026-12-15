import { describe, expect, it } from "vitest";
import { OFFICE, judge, onPr, prWorld, HUMAN_AUTHOR, t, traceOf } from "./support.js";

const STEP = "Open the pull request that points the runner at the new image.";
const followed = onPr("pr.merge_checks_passed", { base: "main", afterMerge: STEP }, OFFICE);
const plain = onPr("pr.merge_checks_passed", { base: "main" }, OFFICE);

describe("merged_follow_up_to_agent", () => {
  it("wakes the author with the step it said follows the merge", () => {
    const world = prWorld({ state: "merged" });
    expect(judge("merged_follow_up_to_agent", followed, world)).toEqual([
      "wake sam (merged) on pr acme-example/shop#9",
    ]);

    const wake = traceOf(followed, world).decisions.find(
      (d) => d.policy === "merged_follow_up_to_agent",
    );

    expect(wake).toMatchObject({
      instruction: expect.stringContaining(
        `you said this comes next on ACME-9:\n> ${STEP}\nDo it now`,
      ),
    });
  });

  it("wakes the ticket's agent for a human's pull request", () => {
    const world = {
      ...prWorld({ state: "merged", author: HUMAN_AUTHOR }),
      tickets: { "ACME-9": t("review", "sam") },
    };

    expect(judge("merged_follow_up_to_agent", followed, world)).toEqual([
      "wake sam (merged) on pr acme-example/shop#9",
    ]);
  });

  it("does nothing when no agent said work follows the merge", () => {
    expect(judge("merged_follow_up_to_agent", plain, prWorld({ state: "merged" }))).toEqual([
      "drop: no agent said work on the ticket follows this merge",
    ]);
  });

  it("leaves a finished ticket and a merge into another branch alone", () => {
    expect(
      judge("merged_follow_up_to_agent", followed, prWorld({ state: "merged" }, "done")),
    ).toMatchObject({ failed: { ticket_status: expect.any(Array) } });

    expect(
      judge(
        "merged_follow_up_to_agent",
        followed,
        prWorld({ state: "merged", baseRef: "sam/acme-8" }),
      ),
    ).toEqual({ failed: { pr_base_default: true } });
  });
});
