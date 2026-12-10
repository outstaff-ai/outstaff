import { beforeEach, describe, expect, it } from "vitest";
import { manualClock } from "#/clock.js";
import { openStore } from "#/store/open.js";
import type { Store } from "#/store/types.js";
import type { ManualClock } from "#/types.js";
import { createEscalated } from "#/workstate/escalated.js";
import type { HeardEvent } from "#/workstate/index.js";
import type { TicketRecord } from "#/workstate/types.js";

const PRIYA = { kind: "agent", id: "priya" };
const SAM = { kind: "agent", id: "sam" };
const ADA = { kind: "human", id: "ada.admin" };
const KEY = "ACME-23";

describe("questions the PM escalated to a human", () => {
  let clock: ManualClock;
  let store: Store;
  let tickets: Map<string, TicketRecord>;

  const book = async () => {
    const e = createEscalated({ store, clock, tickets, retentionMs: 7 * 24 * 3_600_000 });
    await e.load();
    return e;
  };

  /** ACME-23, blocked on sam's question, as the work state has it. */
  const ticket = (o: Partial<TicketRecord> = {}) =>
    tickets.set(KEY, {
      key: KEY,
      title: "Checkout",
      status: "blocked",
      assignee: { kind: "agent", id: "priya" },
      requester: "ada.admin",
      labels: [],
      updatedAt: "2026-10-05T07:00:00.000Z",
      ...o,
    });

  const heard = (
    e: Awaited<ReturnType<typeof book>>,
    type: string,
    actor: HeardEvent["actor"],
    data: Record<string, unknown> = {},
  ) => {
    clock.advance(60_000);
    return e.heard({
      type,
      at: clock.now().toISOString(),
      actor,
      subject: { ticket: KEY },
      data,
    });
  };

  beforeEach(async () => {
    clock = manualClock("2026-10-05T07:33:00.000Z");
    store = await openStore("sqlite::memory:");
    tickets = new Map();
    ticket();
  });

  it("opens on the PM's escalation, and stays open across a restart and a round the agent starts itself", async () => {
    const e = await book();
    await heard(e, "agent.escalated", PRIYA, { kind: "unblock" });
    expect(e.escalatedTo(KEY)).toEqual({ human: "ada.admin", at: "2026-10-05T07:34:00.000Z" });

    // sam's queued round starts: sam takes the ticket itself.
    ticket({ status: "active", assignee: { kind: "agent", id: "sam" } });
    await heard(e, "ticket.assigned", SAM);
    await heard(e, "ticket.moved", SAM, { to: "active" });
    await heard(e, "ticket.commented", SAM, { body: "Still blocked." });

    expect((await book()).escalatedTo(KEY)).toMatchObject({ human: "ada.admin" });
  });

  it("closes when the human acts on the ticket", async () => {
    for (const type of ["ticket.commented", "ticket.moved", "ticket.assigned"]) {
      const e = await book();
      await heard(e, "agent.escalated", PRIYA);
      await heard(e, type, ADA, { body: "Option 2." });
      expect(e.escalatedTo(KEY)).toBeUndefined();
      expect((await book()).escalatedTo(KEY)).toBeUndefined();
    }
  });

  it("closes on an answer given elsewhere, an agent giving the ticket on, or its close", async () => {
    const e = await book();
    await heard(e, "agent.escalated", PRIYA);
    await heard(
      e,
      "ticket.decision_given",
      { kind: "automation", id: "workstate" },
      {
        tickets: [{ ticket: KEY }],
      },
    );

    expect(e.escalatedTo(KEY)).toBeUndefined();

    await heard(e, "agent.escalated", PRIYA);
    ticket({ assignee: { kind: "agent", id: "sam" } });
    await heard(e, "ticket.assigned", PRIYA);
    expect(e.escalatedTo(KEY)).toBeUndefined();

    ticket();
    await heard(e, "agent.escalated", PRIYA);
    await heard(e, "ticket.closed", ADA, { status: "done" });
    expect(e.escalatedTo(KEY)).toBeUndefined();
  });

  it("ignores an untrusted human, and the echo of an office act", async () => {
    const e = await book();
    await heard(e, "agent.escalated", PRIYA);
    await heard(e, "ticket.commented", ADA, { untrusted: true, body: "hi" });
    ticket({ assignee: { kind: "agent", id: "sam" } });
    await heard(e, "ticket.assigned", PRIYA, { echo: "e:hand_back_blocked_to_pm" });
    expect(e.escalatedTo(KEY)).toMatchObject({ human: "ada.admin" });
  });

  it("opens nothing for an escalation that gives the ticket to nobody", async () => {
    const e = await book();
    ticket({ assignee: { kind: "agent", id: "sam" } });
    await heard(e, "agent.escalated", PRIYA);
    ticket({ blockedBy: [{ key: "ACME-9", status: "active" }] });
    await heard(e, "agent.escalated", PRIYA);
    expect(e.escalatedTo(KEY)).toBeUndefined();
  });

  it("is not reported once the ticket has another requester", async () => {
    const e = await book();
    await heard(e, "agent.escalated", PRIYA);
    ticket({ requester: "bea" });
    expect(e.escalatedTo(KEY)).toBeUndefined();
  });
});
