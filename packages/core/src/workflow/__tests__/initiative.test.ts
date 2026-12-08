import { describe, expect, it } from "vitest";
import type { CanonicalStatus } from "#/ports/types.js";
import { checkCondition, createEvaluationContext } from "#/workflow/evaluate.js";
import { initiativeApproval } from "#/workflow/initiative.js";
import { createStaticWorkflowState } from "#/workflow/state.js";
import type { StaticTicket } from "#/workflow/types.js";

const milestone = (status: "planned" | "active" | "done") => ({
  id: "7",
  title: "Checkout",
  status,
});

/** ACME-21, in the backlog, with what the test gives it; ACME-20 is its parent when one is named. */
const state = (ticket: Partial<StaticTicket>, parentStatus?: CanonicalStatus) =>
  createStaticWorkflowState({
    tickets: {
      "ACME-21": { status: "backlog", ...ticket },
      ...(parentStatus ? { "ACME-20": { status: parentStatus } } : {}),
    },
  });

const approval = (ticket: Partial<StaticTicket>, parentStatus?: CanonicalStatus) =>
  initiativeApproval(state(ticket, parentStatus), "ACME-21");

describe("initiativeApproval", () => {
  it("approves a ticket whose milestone is active, whatever its parent", () => {
    expect(approval({ initiative: milestone("active") })).toEqual({
      ok: true,
      detail: "the ticket's initiative is approved: milestone Checkout is active",
    });

    expect(approval({ initiative: milestone("active"), parent: "ACME-20" }, "backlog").ok).toBe(
      true,
    );
  });

  it("approves a ticket whose parent is out of the backlog and open", () => {
    for (const s of ["ready", "active", "review", "blocked"] as const) {
      expect(approval({ parent: "ACME-20" }, s)).toEqual({
        ok: true,
        detail: `the ticket's initiative is approved: parent ACME-20 is ${s}`,
      });
    }
  });

  it("does not approve a planned or finished milestone, or a parent in the backlog or closed", () => {
    expect(approval({ initiative: milestone("planned") })).toEqual({
      ok: false,
      detail: "the ticket's initiative is not approved: milestone Checkout is planned",
    });

    expect(approval({ initiative: milestone("done") }).ok).toBe(false);
    for (const s of ["backlog", "done", "canceled"] as const) {
      expect(approval({ parent: "ACME-20" }, s).ok).toBe(false);
    }

    expect(approval({ initiative: milestone("planned"), parent: "ACME-20" }, "backlog")).toEqual({
      ok: false,
      detail:
        "the ticket's initiative is not approved: milestone Checkout is planned, parent ACME-20 is backlog",
    });

    expect(approval({ parent: "ACME-20" }).detail).toBe(
      "the ticket's initiative is not approved: parent ACME-20 is unknown",
    );
  });

  it("does not approve a ticket in no initiative", () => {
    expect(approval({})).toEqual({
      ok: false,
      detail: "the ticket is in no initiative: no milestone and no parent",
    });
  });
});

describe("the initiative_approved condition", () => {
  const holds = (wanted: boolean, ticket?: string) =>
    checkCondition(
      { initiative_approved: wanted },
      createEvaluationContext(
        {
          type: "ticket.unblocked",
          subject: ticket ? { ticket } : {},
          actor: { kind: "automation", id: "workstate" },
          data: {},
        },
        state({ initiative: milestone("active") }),
      ),
    );

  it("holds as wanted, naming what it read", () => {
    expect(holds(true, "ACME-21")).toEqual({
      ok: true,
      detail: "the ticket's initiative is approved: milestone Checkout is active, wanted approved",
    });

    expect(holds(false, "ACME-21").ok).toBe(false);
  });

  it("is not approved for an event with no ticket", () => {
    expect(holds(true)).toEqual({ ok: false, detail: "no linked ticket, wanted approved" });
    expect(holds(false).ok).toBe(true);
  });
});
