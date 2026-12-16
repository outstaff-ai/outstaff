import { describe, expect, it } from "vitest";
import { unblockedOf } from "#/unblocked-lines.js";

const BASE = {
  ticket: "ACME-2",
  pr: "git.acme.example/acme/app#12",
  number: 12,
  title: "Pick the font",
  branch: "feat/ACME-2-font",
};

describe("unblockedOf", () => {
  it("is empty for any other event", () => {
    expect(unblockedOf("ticket.closed", { blocker: "ACME-2" }, "ACME-3")).toBe("");
  });

  it("says the last blocker closed, also when the stack it carries is unreadable", () => {
    const closed = "ACME-2, which blocked ACME-3, is closed, and no other ticket blocks it.";
    expect(unblockedOf("ticket.unblocked", { blocker: "ACME-2" }, "ACME-3")).toBe(closed);
    expect(
      unblockedOf("ticket.unblocked", { blocker: "ACME-2", stack: [null, 3, {}] }, "ACME-3"),
    ).toBe(closed);

    expect(unblockedOf("ticket.unblocked", { stack: "ACME-2" }, undefined)).toBe(
      ", which blocked , is closed, and no other ticket blocks it.",
    );
  });

  it("names each pull request to stack on, with its branch and link, and how to stack", () => {
    const text = unblockedOf(
      "ticket.unblocked",
      {
        blocker: "ACME-4",
        stack: [
          { ...BASE, url: "https://git.acme.example/pr/12" },
          { ...BASE, ticket: "ACME-4", pr: "app#13", title: 7 },
        ],
      },
      "ACME-3",
    );

    expect(text).toBe(
      "What blocks ACME-3 is now code in a pull request open for review, not merged yet: ACME-2's git.acme.example/acme/app#12 (Pick the font), branch `feat/ACME-2-font`, https://git.acme.example/pr/12; ACME-4's app#13 (), branch `feat/ACME-2-font`. " +
        'A dependency on code is a stack, not a block: start ACME-3 from the branch it builds on, open its pull request against that branch, and say in the description which pull request merges first; rebase when that one merges (`references/git.md`, "Stacked pull requests"). ' +
        "ACME-3 stays linked as blocked until its blockers close. If ACME-3 needs more than that code (its deploy, a decision), say what on ACME-3 and hand back blocked.",
    );
  });
});
