import type { StaticTicket } from "@outstaff/core";
import type { PipelineEvent } from "@outstaff/policy";
import { describe, expect, it } from "vitest";
import { ADA, event, judge, t, traceOf, type World } from "./support.js";

const WORKSTATE = { kind: "automation" as const, id: "workstate" };
const ACTIVE = { id: "7", title: "Checkout", status: "active" as const };
const PLANNED = { ...ACTIVE, status: "planned" as const };

/** ACME-21 was in the backlog, blocked by ACME-20, which was just closed. */
const unblocked = (data: Record<string, unknown> = {}): PipelineEvent =>
  event("ticket.unblocked", {
    subject: { ticket: "ACME-21" },
    actor: WORKSTATE,
    data: { blocker: "ACME-20", closedBy: ADA, ...data },
  });

/** ACME-21 in the backlog with what the test gives it; ACME-19 is its parent, in the given status. */
const world = (
  assignee: string | undefined,
  extra: Partial<StaticTicket>,
  parent?: StaticTicket["status"],
): World => ({
  tickets: {
    "ACME-21": t("backlog", assignee, extra),
    ...(parent ? { "ACME-19": t(parent) } : {}),
  },
  roles: { pm: "priya" },
});

/** Every decision of every policy, in words. */
const decisions = (w: World, e = unblocked()) =>
  traceOf(e, w).decisions.map((d) =>
    d.type === "drop"
      ? `drop: ${d.reason}`
      : `${d.policy}: ${d.type} ${"as" in d ? d.as : "person" in d ? d.person : d.ticket}`,
  );

describe("a backlog ticket of an approved initiative whose blockers closed", () => {
  it("moves to ready for the agent who holds it, who is woken: approved through its milestone", () => {
    const w = world("sam", { initiative: ACTIVE });
    expect(judge("unblocked_to_ready", unblocked(), w)).toEqual([
      "act for sam: move ACME-21 to ready",
      "wake sam (assigned) on ticket ACME-21",
    ]);

    expect(decisions(w)).toEqual(["unblocked_to_ready: act sam", "unblocked_to_ready: wake sam"]);
  });

  it("moves the same way when approved through its parent, out of the backlog", () => {
    for (const parent of ["ready", "active", "review", "blocked"] as const) {
      expect(decisions(world("sam", { parent: "ACME-19" }, parent))).toEqual([
        "unblocked_to_ready: act sam",
        "unblocked_to_ready: wake sam",
      ]);
    }
  });

  it("is only moved when its blocker is a sibling and the parent is with the same agent", () => {
    const w = world("sam", { parent: "ACME-19" }, "active");
    expect(decisions(w, unblocked({ parent: "ACME-19", parentAgent: "sam" }))).toEqual([
      "unblocked_to_ready: act sam",
    ]);
  });

  it("wakes the PM to assign it by role when nobody holds it", () => {
    const w = world(undefined, { initiative: ACTIVE });
    expect(decisions(w)).toEqual(["unblocked_backlog_to_pm: wake priya"]);
    expect(traceOf(unblocked(), w).decisions).toMatchObject([
      {
        type: "wake",
        kind: "reconcile",
        instruction: expect.stringContaining(
          "ACME-20, which blocked ACME-21, is closed, and no other ticket blocks it. ACME-21 is in the backlog of an initiative a trusted human started",
        ),
      },
    ]);

    expect(judge("unblocked_to_ready", unblocked(), w)).toMatchObject({
      failed: expect.anything(),
    });
  });

  it("drops the PM's wake, saying why, when the team has no PM", () => {
    const w: World = { tickets: { "ACME-21": t("backlog", undefined, { initiative: ACTIVE }) } };
    const [drop] = traceOf(unblocked(), w).decisions;
    expect(drop?.type === "drop" && drop.reason).toContain("no PM to start the ticket");
  });

  it("leaves a ticket a human holds alone", () => {
    expect(decisions(world("ada.admin", { initiative: ACTIVE }))).toEqual([
      "drop: no policy matched",
    ]);
  });
});

describe("a backlog ticket of an initiative no human approved", () => {
  it("stays in the backlog, and the trace says why: a planned milestone", () => {
    const w = world("sam", { initiative: PLANNED });
    expect(decisions(w)).toEqual(["drop: no policy matched"]);
    const policy = traceOf(unblocked(), w).policies.find((p) => p.policy === "unblocked_to_ready");
    expect(JSON.stringify(policy)).toContain(
      "the ticket's initiative is not approved: milestone Checkout is planned",
    );

    expect(decisions(world(undefined, { initiative: PLANNED }))).toEqual([
      "drop: no policy matched",
    ]);
  });

  it("stays when its parent is in the backlog too, or closed", () => {
    for (const parent of ["backlog", "done", "canceled"] as const) {
      expect(decisions(world("sam", { parent: "ACME-19" }, parent))).toEqual([
        "drop: no policy matched",
      ]);
    }
  });

  it("stays when it is in no initiative at all", () => {
    for (const assignee of ["sam", undefined]) {
      const w = world(assignee, {});
      expect(decisions(w)).toEqual(["drop: no policy matched"]);
      const pm = traceOf(unblocked(), w).policies.find(
        (p) => p.policy === "unblocked_backlog_to_pm",
      );

      expect(JSON.stringify(pm)).toContain("the ticket is in no initiative");
    }
  });
});
