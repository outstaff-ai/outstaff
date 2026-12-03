import type { CanonicalStatus, Logger } from "@outstaff/core";
import { createFakeTracker } from "@outstaff/core/fakes";
import { describe, expect, it } from "vitest";
import type { Offer } from "#/office-client/index.js";
import { createTicketCheck, resumedTicket } from "#/runner/still-blocked.js";

type WorkItem = Offer["workItem"];

const offer = (kind: string, extra: Partial<WorkItem> = {}): Offer => ({
  workItem: {
    id: "w1",
    kind,
    title: "Ship the release notes",
    priority: 1,
    trigger: "human",
    subject: { type: "ticket", ref: "ACME-1" },
    ticketStatus: "blocked",
    ...extra,
  },
  context: { journal: [], subjects: [{ type: "ticket", ref: "ACME-1" }], links: [] },
});

async function tracker(status: CanonicalStatus, holder: "human" | "agent" | "nobody") {
  const t = createFakeTracker();
  const ada = await t.seed.member({ name: "Ada Admin", username: "ada-admin", kind: "human" });
  const sam = await t.seed.member({ name: "Sam", kind: "agent" });
  const assignee = holder === "human" ? ada.id : holder === "agent" ? sam.id : undefined;
  await t.createIssue({
    title: "Ship the release notes",
    body: "",
    status,
    ...(assignee ? { assignee } : {}),
  });

  return t;
}

const silentLog = (): Logger & { infos: string[] } => {
  const infos: string[] = [];
  return { infos, debug() {}, warn() {}, error() {}, info: (m: string) => void infos.push(m) };
};

describe("resumedTicket", () => {
  it("is the ticket of a comment's round on a blocked ticket, and of an unblocked round", () => {
    expect(resumedTicket(offer("ticket_comment"))).toBe("ACME-1");
    expect(resumedTicket(offer("unblocked"))).toBe("ACME-1");
    expect(resumedTicket(offer("unblocked", { ticketStatus: "ready" }))).toBe("ACME-1");
  });

  it("is none for any other round", () => {
    // A comment on a ticket in review with the human: answering it leaves the ticket there.
    expect(resumedTicket(offer("ticket_comment", { ticketStatus: "review" }))).toBeUndefined();
    for (const kind of [
      "assigned",
      "unblock",
      "asked",
      "question",
      "reconcile",
      "review",
      "merge",
    ]) {
      expect(resumedTicket(offer(kind))).toBeUndefined();
    }

    // The PM holds a teammate's blocked ticket to unblock it: a human's comment there is not her own work resumed.
    expect(resumedTicket(offer("ticket_comment", { assignedToYou: true }))).toBeUndefined();
    const onPr = { subject: { type: "pr", ref: "git.acme.example/acme/app#1" } };
    expect(resumedTicket(offer("ticket_comment", onPr))).toBeUndefined();
    const fromChat = { origin: { kind: "chat" } } as unknown as Partial<WorkItem>;
    expect(resumedTicket(offer("ticket_comment", fromChat))).toBeUndefined();
  });
});

describe("the ticket check", () => {
  it("refuses a done or silent hand-back once while the ticket is still blocked with a human", async () => {
    const t = await tracker("blocked", "human");
    const log = silentLog();
    const check = createTicketCheck(offer("ticket_comment"), t, new Map(), log);
    expect(await check.check("done")).toBe(
      "Not handed back yet: ACME-1 is still blocked and assigned to Ada Admin (@ada-admin), a human. If the work goes on, assign it to yourself (or to whoever owns the work now) and move it to active (`ost ticket assign ACME-1 me`, `ost ticket move ACME-1 active`); when it goes on in sub-tickets, ACME-1 is their active parent, and yours. Then hand back again. If something is still missing, say what on the ticket and hand back blocked. You are asked this once per round.",
    );

    expect(log.infos).toEqual([
      "a hand-back was refused once: its ticket is still blocked or with a human",
    ]);

    expect(await check.check("silent")).toBeUndefined();
  });

  it("says what is wrong: blocked, or with a human outside review", async () => {
    const blocked = createTicketCheck(
      offer("unblocked"),
      await tracker("blocked", "agent"),
      new Map(),
    );

    expect(await blocked.check("silent")).toMatch(
      /^Not handed back yet: ACME-1 is still blocked\. /,
    );

    const human = createTicketCheck(
      offer("ticket_comment"),
      await tracker("active", "human"),
      new Map(),
    );

    expect(await human.check("done")).toMatch(
      /^Not handed back yet: ACME-1 is still assigned to Ada Admin \(@ada-admin\), a human, in active\. /,
    );
  });

  it("takes a ticket the agent took, a review hand-off, a closed ticket, and a blocked hand-back", async () => {
    for (const [status, holder] of [
      ["active", "agent"],
      ["active", "nobody"],
      ["review", "human"],
      ["done", "human"],
      ["canceled", "human"],
    ] as const) {
      const check = createTicketCheck(
        offer("ticket_comment"),
        await tracker(status, holder),
        new Map(),
      );

      expect(await check.check("done")).toBeUndefined();
    }

    const t = await tracker("blocked", "human");
    expect(
      await createTicketCheck(offer("ticket_comment"), t, new Map()).check("blocked"),
    ).toBeUndefined();
  });

  it("takes a ticket the agent itself blocked in the round: that hand-back is blocked anyway", async () => {
    const t = await tracker("blocked", "human");
    const moved = new Map([["ACME-1", "blocked"]]);
    expect(
      await createTicketCheck(offer("ticket_comment"), t, moved).check("done"),
    ).toBeUndefined();
  });

  it("checks nothing in other rounds, without a tracker, or when the ticket cannot be read", async () => {
    const t = await tracker("blocked", "human");
    expect(await createTicketCheck(offer("asked"), t, new Map()).check("silent")).toBeUndefined();
    expect(
      await createTicketCheck(offer("ticket_comment"), undefined, new Map()).check("done"),
    ).toBeUndefined();

    const missing = offer("ticket_comment", { subject: { type: "ticket", ref: "ACME-404" } });
    expect(await createTicketCheck(missing, t, new Map()).check("done")).toBeUndefined();
  });
});
