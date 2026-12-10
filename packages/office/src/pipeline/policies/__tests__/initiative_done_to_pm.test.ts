import { describe, expect, it } from "vitest";
import { event, judge, OFFICE, t, traceOf, type World } from "./support.js";

const M1 = { id: "7", title: "Checkout", status: "active" as const };

/** The facts the office raises with a finished milestone. */
const MILESTONE = {
  kind: "milestone",
  id: "7",
  title: "Checkout",
  label: "milestone Checkout (7)",
  done: [
    {
      ticket: "ACME-21",
      title: "Show the balance",
      prs: [{ ref: "acme/shop#12", url: "https://code.example/acme/shop/pull/12" }],
    },
    { ticket: "ACME-22", title: "Pay with points", prs: [] },
  ],
  canceled: [{ ticket: "ACME-23", title: "Pay in instalments" }],
  followups: [{ ticket: "ACME-40", title: "Rate-limit the balance", from: "ACME-21" }],
  people: ["sam", "kofi"],
  from: "2026-09-01T08:00:00.000Z",
  to: "2026-10-05T09:00:00.000Z",
  usage: { costUsd: 12.4, runs: 31, hours: 6.5 },
  tell: ["ada.admin"],
};

/** A finished parent the office knows little of. */
const PARENT = {
  kind: "parent",
  id: "ACME-30",
  title: "Gift cards",
  label: "parent ticket ACME-30 (Gift cards)",
  done: [{ ticket: "ACME-30", title: "Gift cards", prs: [] }],
  canceled: [],
  followups: [],
  people: [],
  to: "2026-10-05T09:00:00.000Z",
  tell: [],
};

const finished = (ticket: string, data: Record<string, unknown>) =>
  event("initiative.finished", { subject: { ticket }, actor: OFFICE, data });

const world: World = {
  tickets: { "ACME-22": t("done", "kofi", { initiative: M1 }), "ACME-30": t("done", "sam") },
  roles: { pm: "priya" },
};

const instructionOf = (e: ReturnType<typeof finished>) =>
  (
    traceOf(e, world).decisions.find((d) => d.policy === "initiative_done_to_pm") as {
      instruction: string;
    }
  ).instruction;

describe("initiative_done_to_pm", () => {
  it("wakes the PM on the milestone's last closed ticket with the facts, to summarise and propose nothing", () => {
    expect(judge("initiative_done_to_pm", finished("ACME-22", MILESTONE), world)).toEqual([
      "wake priya (initiative_done) on ticket ACME-22",
    ]);

    const text = instructionOf(finished("ACME-22", MILESTONE));
    expect(text).toContain(
      "Initiative milestone Checkout (7) is finished: everything in it the office knows is done or canceled. Check with `ost milestone show 7` that nothing in it is left, then close it (`ost milestone status 7 done`).",
    );

    expect(text).toContain(
      "Done, with their merged pull requests:\n- ACME-21: Show the balance (merged: acme/shop#12 (https://code.example/acme/shop/pull/12))\n- ACME-22: Pay with points (no merged pull request)\n",
    );

    expect(text).toContain("Canceled (read each one for why):\n- ACME-23: Pay in instalments\n");
    expect(text).toContain(
      "still in the backlog:\n- ACME-40: Rate-limit the balance (filed from ACME-21)\n",
    );

    expect(text).toContain(
      "Who worked on it: sam, kofi. When: from 2026-09-01 to 2026-10-05. Cost and agent time: $12.40 over 31 rounds, 6.5 hours of agent time.",
    );

    expect(text).toContain(
      "in one comment on ACME-22 that starts with `Shipped:`; mention ada.admin in it (who approved it, as far as the office knows)",
    );

    expect(text).toContain("Propose no next initiative");
    expect(text).not.toContain("{{");
  });

  it("wakes the PM on a finished parent, saying what the office does not know", () => {
    expect(judge("initiative_done_to_pm", finished("ACME-30", PARENT), world)).toEqual([
      "wake priya (initiative_done) on ticket ACME-30",
    ]);

    const text = instructionOf(finished("ACME-30", PARENT));
    expect(text).toContain(
      "Initiative parent ticket ACME-30 (Gift cards) is finished: everything in it the office knows is done or canceled. Check with `ost ticket show ACME-30` that it and its sub-tickets are all done or canceled.",
    );

    expect(text).toContain("Canceled (read each one for why):\nnone\n");
    expect(text).toContain(
      "Who worked on it: none the office knows. When: until 2026-10-05. Cost and agent time: not known.",
    );

    expect(text).toContain(
      "mention no one: the office does not know who approved it, and sends it to every trusted human in chat",
    );
  });

  it("wakes no one on a team without a PM", () => {
    expect(
      judge("initiative_done_to_pm", finished("ACME-22", MILESTONE), { ...world, roles: {} }),
    ).toEqual([expect.stringMatching(/^drop: .*role:pm/)]);
  });
});
