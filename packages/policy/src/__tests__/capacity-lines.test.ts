import { describe, expect, it } from "vitest";
import { capacityVariables } from "#/capacity-lines.js";

describe("capacityVariables", () => {
  it("is empty for an event that is not a capacity look", () => {
    expect(capacityVariables({})).toEqual({ startable: "", candidates: "", proposed: "" });
  });

  it("says none for an empty or unreadable list", () => {
    expect(
      capacityVariables({
        kind: "capacity",
        startable: "ACME-1",
        candidates: [null, 3],
        proposed: [],
      }),
    ).toEqual({ startable: "none", candidates: "none", proposed: "none" });
  });

  it("lists each ticket, initiative and proposal on a line of its own", () => {
    const lines = capacityVariables({
      kind: "capacity",
      startable: [
        {
          ticket: "ACME-21",
          title: "Show the balance",
          initiative: "milestone Checkout (7)",
          assignee: "sam",
        },
        { ticket: "ACME-22", title: "Pay with points", initiative: "parent ACME-20" },
      ],
      candidates: [
        { label: "milestone Wish lists (8)", tickets: ["ACME-31", 4] },
        { label: "ticket ACME-40", tickets: "ACME-40" },
      ],
      proposed: [
        {
          label: "milestone Wish lists (8)",
          ticket: "ACME-31",
          at: "2030-01-01T08:00:00.000Z",
          outcome: "not approved",
        },
      ],
    });

    expect(lines).toEqual({
      startable:
        "- ACME-21: Show the balance (milestone Checkout (7), with sam)\n- ACME-22: Pay with points (parent ACME-20, nobody holds it)",
      candidates: "- milestone Wish lists (8): ACME-31, \n- ticket ACME-40: ",
      proposed: "- milestone Wish lists (8), on ACME-31 at 2030-01-01T08:00:00.000Z: not approved",
    });
  });
});
