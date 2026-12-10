import { createFakeTracker, createFakeVcs, type FakeTracker } from "@outstaff/core/fakes";
import type { CanonicalStatus, WorkflowEvent } from "@outstaff/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { manualClock } from "#/clock.js";
import { teamConfig } from "#/intake/__tests__/test-support.js";
import { openStore } from "#/store/open.js";
import type { Store } from "#/store/types.js";
import type { ManualClock } from "#/types.js";
import { createWorkState } from "#/workstate/workstate.js";
import type { WorkState } from "#/workstate/types.js";

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const DANA = { kind: "human" as const, id: "dana" };
const PIA = { kind: "agent" as const, id: "pia" };

describe("work state: the backlog the PM looks at when the team has capacity", () => {
  let clock: ManualClock;
  let store: Store;
  let tracker: FakeTracker;
  let ws: WorkState;
  let n = 0;

  beforeEach(async () => {
    clock = manualClock();
    store = await openStore("sqlite::memory:", { now: () => clock.now() });
    tracker = createFakeTracker({ now: clock.now });
    const base = teamConfig();
    ws = await createWorkState({
      store,
      ports: { vcs: createFakeVcs({ now: clock.now }), tracker },
      team: {
        ...base,
        people: [...base.people, { ...base.people[0]!, handle: "pia", name: "Pia", role: "pm" }],
      },
      clock,
      logger: silent,
    });
  });

  afterEach(async () => {
    await ws.stop();
    await store.close();
  });

  const apply = (event: WorkflowEvent) =>
    ws.apply(event, { source: "tracker", externalId: `e${++n}`, trusted: true });

  const ticket = async (title: string, status: CanonicalStatus) => {
    clock.advance(1_000);
    const { key } = await tracker.createIssue({ title, body: "", status });
    await apply({ type: "ticket.moved", subject: { ticket: key }, actor: DANA, data: {} });
    return key;
  };

  const reread = (key: string) =>
    apply({ type: "ticket.moved", subject: { ticket: key }, actor: DANA, data: {} });

  it("lists backlog tickets of approved initiatives that may start, and groups the others by initiative", async () => {
    const checkout = await tracker.createInitiative!({ title: "Checkout", status: "active" });
    const wishes = await tracker.createInitiative!({ title: "Wish lists" });
    const parent = await ticket("Loyalty", "backlog");
    const open = await ticket("Still open", "active");
    const [pay, waits, wish1, wish2, sub, alone] = [
      await ticket("Pay", "backlog"),
      await ticket("Waits", "backlog"),
      await ticket("Save a wish", "backlog"),
      await ticket("Share a wish", "backlog"),
      await ticket("Earn points", "backlog"),
      await ticket("Dark mode", "backlog"),
    ];

    await ticket("Started already", "ready");
    for (const key of [pay, waits]) {
      await tracker.setInitiative!(key, checkout.id);
    }

    for (const key of [wish1, wish2]) {
      await tracker.setInitiative!(key, wishes.id);
    }

    await tracker.setParent!(sub, parent);
    await tracker.link(open, waits, "blocks");
    for (const key of [pay, waits, wish1, wish2, sub]) {
      await reread(key);
    }

    expect(ws.backlog()).toEqual({
      startable: [{ ticket: pay, title: "Pay", initiative: `milestone Checkout (${checkout.id})` }],
      candidates: [
        // The parent waits in the backlog itself: it and its sub-ticket are one initiative.
        { key: `ticket:${parent}`, label: `ticket ${parent}`, tickets: [parent, sub] },
        { key: `ticket:${alone}`, label: `ticket ${alone}`, tickets: [alone] },
        {
          key: `milestone:${wishes.id}`,
          label: `milestone Wish lists (${wishes.id})`,
          tickets: [wish1, wish2],
        },
      ],
    });
  });

  it("records the PM's Proposal: comment on a ticket as a proposal of its initiative, and nothing else", async () => {
    const wishes = await tracker.createInitiative!({ title: "Wish lists" });
    const wish = await ticket("Save a wish", "backlog");
    await tracker.setInitiative!(wish, wishes.id);
    const comment = (actor: WorkflowEvent["actor"], body: string, more = {}) =>
      apply({
        type: "ticket.commented",
        subject: { ticket: wish },
        actor,
        data: { body, url: `https://tracker.example/${wish}#c${n}`, ...more },
      });

    await comment(DANA, "Proposal: start Wish lists.");
    await comment({ kind: "agent", id: "sam" }, "Proposal: start Wish lists.");
    await comment(PIA, "Started nothing yet.");
    expect(await ws.proposals()).toEqual([]);

    await comment(PIA, "Proposal: start milestone Wish lists: saving and sharing wishes.");
    expect(await ws.proposals()).toEqual([
      {
        key: `milestone:${wishes.id}`,
        label: `milestone Wish lists (${wishes.id})`,
        ticket: wish,
        at: clock.now().toISOString(),
        url: expect.stringContaining(wish),
      },
    ]);

    // The humans it mentions are those asked to approve it: a finished initiative's summary goes to them.
    await comment(PIA, "Proposal: start Wish lists, @ada.", { mentionedHumans: ["ada.admin"] });
    expect((await ws.proposals()).at(-1)).toMatchObject({ to: ["ada.admin"] });
  });
});
