import type { Logger, TeamConfig } from "@outstaff/core";
import type { PipelineEvent, ReadyTicket } from "@outstaff/policy";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { manualClock } from "#/clock.js";
import { teamConfig } from "#/intake/__tests__/test-support.js";
import { createCapacity } from "#/office-capacity.js";
import type { CapacityOptions } from "#/office-capacity.types.js";
import { openStore } from "#/store/open.js";
import type { Store } from "#/store/types.js";
import type { Trace } from "#/pipeline/trace.types.js";
import type { ManualClock } from "#/types.js";
import type { BacklogView, InitiativeProposal } from "#/workstate/index.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const silent: Logger = { debug() {}, info() {}, warn() {}, error() {} };

/** The test team, with pia as its PM. */
const team = (policies: Record<string, unknown> = {}): TeamConfig => {
  const base = teamConfig({ policies });
  return {
    ...base,
    people: [...base.people, { ...base.people[0]!, handle: "pia", name: "Pia", role: "pm" }],
  };
};

const STARTABLE: BacklogView = {
  startable: [
    { ticket: "ACME-21", title: "Show the balance", initiative: "milestone Checkout (7)" },
  ],
  candidates: [{ key: "milestone:8", label: "milestone Wish lists (8)", tickets: ["ACME-31"] }],
};

const ONLY_CANDIDATE: BacklogView = { startable: [], candidates: STARTABLE.candidates };

describe("the team's capacity", () => {
  let clock: ManualClock;
  let store: Store;
  let raised: PipelineEvent[];
  let backlog: BacklogView;
  let ready: Record<string, ReadyTicket[]>;
  let proposals: InitiativeProposal[];
  let approved: Set<string>;
  let refreshed: string[];

  const capacity = (over: Partial<CapacityOptions> = {}) =>
    createCapacity({
      team: team(),
      store,
      workState: {
        readyTickets: (p) => ready[p] ?? [],
        backlog: () => backlog,
        proposals: async () => proposals,
        refreshTicket: async (k) => void refreshed.push(k),
        initiativeOf: (k) =>
          approved.has(k) ? { id: "8", title: "Wish lists", status: "active" } : undefined,
        parentOf: () => undefined,
        ticketStatus: () => "backlog",
      },
      pipeline: {
        judge: async (e) => {
          raised.push(e);
          return { decisions: [] } as unknown as Trace;
        },
      },
      clock,
      logger: silent,
      ...over,
    });

  /** A round of the person's that ran and ended now. */
  const worked = async (person: string, kind = "assigned") => {
    clock.advance(MINUTE);
    const item = await store.enqueue({ person, kind, title: kind, trigger: "human" });
    await store.updateItem(item.id, { status: "done" });
    return item;
  };

  const kinds = () => raised.map((e) => [e.actor.id, e.data["via"], e.subject.ticket]);

  beforeEach(async () => {
    clock = manualClock("2030-01-01T08:00:00.000Z");
    store = await openStore("sqlite::memory:", { now: () => clock.now() });
    raised = [];
    backlog = STARTABLE;
    ready = {};
    proposals = [];
    approved = new Set();
    refreshed = [];
  });

  afterEach(async () => {
    await store.close();
  });

  it("wakes the PM once per idle stretch: not again until an agent has worked since", async () => {
    const c = capacity();
    await worked("sam");
    await c.check(["sam"], "idle");
    expect(kinds()).toEqual([["sam", "idle", "ACME-21"]]);
    expect(raised[0]).toMatchObject({
      type: "agent.idle",
      data: { kind: "capacity", startable: STARTABLE.startable, candidates: STARTABLE.candidates },
    });

    // The same idle stretch: the tick, a reconnect, another idle agent, a restart (the mark is in the store).
    await c.check(["sam"], "idle");
    await capacity().check(["sam", "pia"], "idle");
    expect(raised).toHaveLength(1);

    // The PM's own looks at the board are not work.
    for (const kind of ["capacity", "reconcile", "unblock", "initiative_done", "chat"]) {
      await worked("pia", kind);
    }

    await c.check(["pia", "sam"], "idle");
    expect(raised).toHaveLength(1);

    // sam works again: a new stretch.
    await worked("sam");
    await c.check(["sam"], "idle");
    expect(kinds()).toEqual([
      ["sam", "idle", "ACME-21"],
      ["sam", "idle", "ACME-21"],
    ]);
  });

  it("does not count an idle agent that did not work since, an agent with work queued or ready, or an empty backlog", async () => {
    const c = capacity();
    await c.check(["sam"], "idle");
    expect(raised).toEqual([]);

    await worked("sam");
    await store.enqueue({ person: "sam", kind: "assigned", title: "next", trigger: "human" });
    await c.check(["sam"], "idle");
    expect(raised).toEqual([]);

    const [queued] = await store.listItems({ person: "sam", status: "queued" });
    await store.updateItem(queued!.id, { status: "canceled" });
    ready = { sam: [{ key: "ACME-5", readyAt: clock.now().toISOString() }] };
    await c.check(["sam"], "idle");
    expect(raised).toEqual([]);

    ready = {};
    backlog = { startable: [], candidates: [] };
    await c.check(["sam"], "idle");
    expect(raised).toEqual([]);

    // A ready ticket sam handed back silent is no work to start: nothing more is ready.
    backlog = STARTABLE;
    ready = { sam: [{ key: "ACME-5", readyAt: "x", silencedAt: clock.now().toISOString() }] };
    await c.check(["sam"], "idle");
    expect(raised).toHaveLength(1);
  });

  it("the board sweep wakes the PM for an idle team nobody woke it for yet, then once per stretch", async () => {
    const c = capacity();
    await c.check(["sam", "noor", "pia"], "sweep");
    expect(kinds()).toEqual([["sam", "sweep", "ACME-21"]]);

    await c.check(["sam", "noor", "pia"], "sweep");
    expect(raised).toHaveLength(1);

    await worked("noor", "review");
    await c.check(["sam", "noor", "pia"], "sweep");
    expect(raised).toHaveLength(2);
  });

  it("is off with policies.backlog.capacity false, and on a team with no PM", async () => {
    await worked("sam");
    await capacity({ team: team({ backlog: { capacity: false } }) }).check(["sam"], "idle");
    await capacity({ team: teamConfig() }).check(["sam"], "sweep");
    expect(raised).toEqual([]);
  });

  it("leaves out an initiative proposed within repropose_days that no human approved, once per stretch", async () => {
    backlog = ONLY_CANDIDATE;
    proposals = [
      {
        key: "milestone:8",
        label: "milestone Wish lists (8)",
        ticket: "ACME-31",
        at: clock.now().toISOString(),
      },
    ];

    const c = capacity();
    await worked("sam");
    await c.check(["sam"], "idle");
    expect(raised).toEqual([]);
    expect(refreshed).toEqual(["ACME-31"]);

    // The office looked, so it does not read the proposals again until an agent has worked since.
    await c.check(["sam"], "idle");
    await c.check(["sam"], "sweep");
    expect(refreshed).toEqual(["ACME-31"]);

    // After repropose_days (7) it may be proposed again, and the PM sees it was proposed before.
    clock.advance(7 * DAY + MINUTE);
    await worked("sam");
    await c.check(["sam"], "idle");
    expect(kinds()).toEqual([["sam", "idle", "ACME-31"]]);
    expect(raised[0]!.data["proposed"]).toEqual([]);
  });

  it("lists the recent proposals with their outcome, and an approved one leaves the candidates by itself", async () => {
    proposals = [
      {
        key: "milestone:9",
        label: "milestone Loyalty (9)",
        ticket: "ACME-41",
        at: clock.now().toISOString(),
      },
      {
        key: "milestone:8",
        label: "milestone Wish lists (8)",
        ticket: "ACME-31",
        at: clock.now().toISOString(),
      },
    ];

    approved.add("ACME-41");
    await worked("sam");
    await capacity({ team: team({ backlog: { repropose_days: 3 } }) }).check(["sam"], "idle");
    expect(raised[0]!.data).toMatchObject({
      candidates: [],
      proposed: [
        { key: "milestone:9", outcome: "approved" },
        { key: "milestone:8", outcome: "not approved" },
      ],
    });
  });
});
