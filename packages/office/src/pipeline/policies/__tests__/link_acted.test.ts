import { describe, expect, it } from "vitest";
import { event, judge, t, traceOf } from "./support.js";

const DASHBOARD = { kind: "automation" as const, id: "link" };

const acted = (action: "unblock" | "review", note?: string) =>
  event("link.acted", {
    subject: { ticket: "ACME-3" },
    actor: DASHBOARD,
    data: { action, by: "dash", ...(note ? { note } : {}) },
  });

describe("link_unblock_to_agent", () => {
  it("has the assignee comment, move the ticket to ready and be woken, with the note quoted as data", () => {
    const world = { tickets: { "ACME-3": t("blocked", "sam") } };
    expect(
      judge("link_unblock_to_agent", acted("unblock", "Use the sandbox.\nIt is open."), world),
    ).toEqual([
      "act for sam: comment on ACME-3, move ACME-3 to ready",
      "wake sam (unblocked) on ticket ACME-3",
    ]);

    const [act, wake] = traceOf(
      acted("unblock", "Use the sandbox.\nIt is open."),
      world,
    ).decisions.filter((d) => d.policy === "link_unblock_to_agent");

    expect(act).toMatchObject({
      ops: [
        {
          op: "comment",
          on: { ticket: "ACME-3" },
          body: "Unblocked from the dashboard (not signed in), as dash says:\n> Use the sandbox.\n> It is open.",
        },
        { op: "move", ticket: "ACME-3", to: "ready" },
      ],
    });

    expect(wake).toMatchObject({
      kind: "unblocked",
      instruction: expect.stringContaining("trusted human's answer to what you were blocked on"),
    });

    expect(wake).toMatchObject({
      instruction: expect.stringContaining("> Use the sandbox.\n> It is open."),
    });
  });

  it("breaks an @handle in the note, so it wakes no one", () => {
    const world = { tickets: { "ACME-3": t("blocked", "sam") } };
    const decisions = traceOf(acted("unblock", "Ask @kwame."), world).decisions;
    const body = JSON.stringify(decisions.filter((d) => d.policy === "link_unblock_to_agent"));
    expect(body).toContain("> Ask @\u200dkwame.");
    expect(body).not.toContain("@kwame");
  });

  it("does nothing when a human has moved the ticket on, or for a review", () => {
    expect(
      judge("link_unblock_to_agent", acted("unblock", "Go."), {
        tickets: { "ACME-3": t("active", "sam") },
      }),
    ).toHaveProperty("failed");

    expect(
      judge("link_unblock_to_agent", acted("review"), {
        tickets: { "ACME-3": t("blocked", "sam") },
      }),
    ).toEqual(["drop: the dashboard did not ask to unblock"]);
  });
});

describe("link_review_comment", () => {
  it("has the assignee comment on a ticket in review and wakes no one", () => {
    const world = { tickets: { "ACME-3": t("review", "sam") } };
    expect(judge("link_review_comment", acted("review", "Please look."), world)).toEqual([
      "act for sam: comment on ACME-3",
    ]);

    expect(
      traceOf(acted("review", "Please look."), world).decisions.some((d) => d.type === "wake"),
    ).toBe(false);
  });

  it("posts no empty quote without a note, and breaks an @handle in one", () => {
    const world = { tickets: { "ACME-3": t("review", "sam") } };
    const bodyOf = (note?: string) =>
      JSON.stringify(
        traceOf(acted("review", note), world).decisions.filter(
          (d) => d.policy === "link_review_comment",
        ),
      );

    expect(bodyOf()).toContain("as dash says so.");
    expect(bodyOf()).not.toContain("> ");
    expect(bodyOf("cc @kwame")).not.toContain("@kwame");
  });

  it("does nothing for an unblock or a ticket not in review", () => {
    expect(
      judge("link_review_comment", acted("unblock", "Go."), {
        tickets: { "ACME-3": t("review", "sam") },
      }),
    ).toEqual(["drop: the dashboard did not ask for a review"]);

    expect(
      judge("link_review_comment", acted("review"), { tickets: { "ACME-3": t("active", "sam") } }),
    ).toHaveProperty("failed");
  });
});
