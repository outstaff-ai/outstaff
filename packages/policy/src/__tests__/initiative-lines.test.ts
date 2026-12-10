import { describe, expect, it } from "vitest";
import { initiativeVariables } from "#/initiative-lines.js";

describe("initiativeVariables", () => {
  it("is empty for any other event", () => {
    expect(Object.values(initiativeVariables("ticket.closed", { kind: "milestone" }))).toEqual(
      Array(9).fill(""),
    );
  });

  it("says none, or not known, for what the event does not carry", () => {
    expect(initiativeVariables("initiative.finished", { kind: "parent", id: "ACME-30" })).toEqual({
      initiative: "",
      "initiative.check":
        "Check with `ost ticket show ACME-30` that it and its sub-tickets are all done or canceled.",
      "initiative.done": "none",
      "initiative.canceled": "none",
      "initiative.followups": "none",
      "initiative.people": "none the office knows",
      "initiative.dates": "until now",
      "initiative.usage": "not known",
      "initiative.tell":
        "mention no one: the office does not know who approved it, and sends it to every trusted human in chat",
    });
  });

  it("puts a title on one line, and lists each ticket on a line of its own", () => {
    const lines = initiativeVariables("initiative.finished", {
      kind: "milestone",
      id: "7",
      label: "milestone Checkout (7)",
      done: [
        { ticket: "ACME-21", title: "Show\nthe balance", prs: [{ ref: "acme/shop#12" }] },
        "ACME-22",
      ],
      canceled: [{ ticket: "ACME-23", title: "Pay in instalments" }],
      followups: [{ ticket: "ACME-40", title: "Rate-limit it" }],
      people: ["sam", 3],
      from: "2026-09-01T08:00:00.000Z",
      to: "2026-10-05T09:00:00.000Z",
      usage: { costUsd: 0.5, runs: 1 },
      tell: ["ada.admin", "grace.lead"],
    });

    expect(lines).toMatchObject({
      initiative: "milestone Checkout (7)",
      "initiative.check":
        "Check with `ost milestone show 7` that nothing in it is left, then close it (`ost milestone status 7 done`).",
      "initiative.done": "- ACME-21: Show the balance (merged: acme/shop#12)",
      "initiative.canceled": "- ACME-23: Pay in instalments",
      "initiative.followups": "- ACME-40: Rate-limit it",
      "initiative.people": "sam",
      "initiative.dates": "from 2026-09-01 to 2026-10-05",
      "initiative.usage": "$0.50 over 1 round",
    });

    expect(lines["initiative.tell"]).toMatch(/^mention ada.admin and grace.lead in it/);
  });

  it("links a merged pull request, names where a follow-up came from, and gives the agent time", () => {
    const lines = initiativeVariables("initiative.finished", {
      kind: "parent",
      id: "ACME-30",
      done: [
        null,
        {
          ticket: "ACME-30",
          title: "Gift cards",
          prs: [{ ref: "acme/shop#14", url: "https://code.example/acme/shop/pull/14" }],
        },
        { ticket: "ACME-31", title: "Print them" },
      ],
      followups: [{ ticket: "ACME-41", title: "Expire them", from: "ACME-30" }],
      usage: { runs: 2, hours: 1.5 },
    });

    expect(lines).toMatchObject({
      "initiative.done":
        "- ACME-30: Gift cards (merged: acme/shop#14 (https://code.example/acme/shop/pull/14))\n- ACME-31: Print them (no merged pull request)",
      "initiative.followups": "- ACME-41: Expire them (filed from ACME-30)",
      "initiative.usage": "$0.00 over 2 rounds, 1.5 hours of agent time",
    });

    expect(initiativeVariables("initiative.finished", { usage: null })["initiative.usage"]).toBe(
      "not known",
    );
  });
});
