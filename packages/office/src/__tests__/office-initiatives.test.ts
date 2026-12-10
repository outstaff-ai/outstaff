import type { Logger, WorkflowEvent } from "@outstaff/core";
import type { PipelineEvent } from "@outstaff/policy";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { manualClock } from "#/clock.js";
import { createInitiatives } from "#/office-initiatives.js";
import type { InitiativesOptions } from "#/office-initiatives.types.js";
import type { Trace } from "#/pipeline/trace.types.js";
import { openStore } from "#/store/open.js";
import type { Store } from "#/store/types.js";
import type { ManualClock } from "#/types.js";
import type { InitiativeProposal, PrRecord, TicketRecord } from "#/workstate/index.js";

const MINUTE = 60_000;
const silent: Logger = { debug() {}, info() {}, warn() {}, error() {} };
const CHECKOUT = { id: "7", title: "Checkout", status: "active" as const };

const rec = (
  key: string,
  status: NonNullable<TicketRecord["status"]>,
  more: Partial<TicketRecord> = {},
): TicketRecord => ({
  key,
  title: `Title of ${key}`,
  status,
  labels: [],
  updatedAt: "2030-01-01T08:00:00.000Z",
  ...more,
});

const merged = (number: number, ticket: string) =>
  ({
    ref: { repo: { owner: "acme", name: "shop" }, number },
    url: `https://code.example/acme/shop/pull/${number}`,
    state: "merged",
    ticket,
  }) as PrRecord;

const closed = (ticket: string): WorkflowEvent => ({
  type: "ticket.closed",
  subject: { ticket },
  actor: { kind: "automation", id: "workstate" },
  data: { status: "done" },
});

describe("finished initiatives", () => {
  let clock: ManualClock;
  let store: Store;
  let raised: PipelineEvent[];
  let tickets: Map<string, TicketRecord>;
  let prs: PrRecord[];
  let proposals: InitiativeProposal[];

  const put = (...recs: TicketRecord[]) => recs.forEach((r) => tickets.set(r.key, r));
  const all = () => [...tickets.values()];

  const workState: InitiativesOptions["workState"] = {
    ticket: (k) => tickets.get(k),
    ticketStatus: (k) => tickets.get(k)?.status,
    initiativeOf: (k) => tickets.get(k)?.initiative,
    initiativeTickets: (id) =>
      all()
        .filter((t) => t.initiative?.id === id)
        .map((t) => t.key),
    parentOf: (k) => tickets.get(k)?.parent,
    subTickets: (k) =>
      all()
        .filter((t) => t.parent === k)
        .map((t) => t.key),
    prsOfTicket: (k) => prs.filter((p) => p.ticket === k),
    requester: (k) => tickets.get(k)?.requester,
    proposals: async () => proposals,
  };

  const initiatives = () =>
    createInitiatives({
      store,
      workState,
      pipeline: {
        judge: async (e) => {
          raised.push(e);
          return { decisions: [] } as unknown as Trace;
        },
      },
      clock,
      logger: silent,
    });

  /** A finished round of the person's on the ticket, `minutes` long, costing `cost`. */
  const worked = async (person: string, ticket: string, minutes: number, cost: number) => {
    const item = await store.enqueue({
      person,
      kind: "assigned",
      title: ticket,
      trigger: "human",
      subject: { type: "ticket", ref: ticket },
    });

    const run = await store.startRun(item.id);
    await store.recordRunUsage(run.id, "s1", [
      {
        model: "m",
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        costUsd: cost,
      },
    ]);

    clock.advance(minutes * MINUTE);
    await store.finishRun(run.id, { outcome: "done" });
    return item;
  };

  beforeEach(async () => {
    clock = manualClock("2030-01-01T08:00:00.000Z");
    store = await openStore("sqlite::memory:", { now: () => clock.now() });
    raised = [];
    tickets = new Map();
    prs = [];
    proposals = [];
  });

  afterEach(async () => {
    await store.close();
  });

  it("raises a milestone once its last open ticket closes, on that ticket, with its facts", async () => {
    put(
      rec("ACME-21", "done", { initiative: CHECKOUT, blocks: ["ACME-40"] }),
      rec("ACME-22", "active", { initiative: CHECKOUT }),
      rec("ACME-23", "canceled", { initiative: CHECKOUT }),
      rec("ACME-40", "backlog"),
      rec("ACME-41", "backlog"),
    );

    prs = [merged(12, "ACME-21"), merged(13, "ACME-22")];
    const sam = await worked("sam", "ACME-21", 60, 1.5);
    await store.addItemRefs(sam.id, [
      { type: "ticket", ref: "ACME-41", role: "created", source: "ticket_create" },
    ]);

    await worked("kofi", "ACME-22", 30, 0.5);
    const c = initiatives();
    await c.afterEvent(closed("ACME-21"));
    expect(raised).toEqual([]);

    put(rec("ACME-22", "done", { initiative: CHECKOUT }));
    proposals = [
      {
        key: "milestone:7",
        label: "milestone Checkout (7)",
        ticket: "ACME-21",
        at: "x",
        to: ["ada.admin"],
      },
    ];

    await c.afterEvent(closed("ACME-22"));
    expect(raised).toHaveLength(1);
    expect(raised[0]).toMatchObject({
      type: "initiative.finished",
      subject: { ticket: "ACME-22" },
      data: {
        kind: "milestone",
        id: "7",
        label: "milestone Checkout (7)",
        done: [
          {
            ticket: "ACME-21",
            title: "Title of ACME-21",
            prs: [{ ref: "acme/shop#12", url: "https://code.example/acme/shop/pull/12" }],
          },
          { ticket: "ACME-22", title: "Title of ACME-22", prs: [{ ref: "acme/shop#13" }] },
        ],
        canceled: [{ ticket: "ACME-23", title: "Title of ACME-23" }],
        followups: [
          { ticket: "ACME-41", title: "Title of ACME-41", from: "ACME-21" },
          { ticket: "ACME-40", title: "Title of ACME-40", from: "ACME-21" },
        ],
        people: ["sam", "kofi"],
        from: "2030-01-01T08:00:00.000Z",
        to: "2030-01-01T09:30:00.000Z",
        usage: { costUsd: 2, runs: 2, hours: 1.5 },
        tell: ["ada.admin"],
      },
    });
  });

  it("raises a parent in no milestone once it and every sub-ticket closed, in either order", async () => {
    put(
      rec("ACME-30", "review", { requester: "ada.admin" }),
      rec("ACME-31", "done", { parent: "ACME-30" }),
      rec("ACME-32", "active", { parent: "ACME-30" }),
    );

    const c = initiatives();
    put(rec("ACME-32", "canceled", { parent: "ACME-30" }));
    await c.afterEvent(closed("ACME-32"));
    expect(raised).toEqual([]);

    // The parent closes after its last sub-ticket.
    put(rec("ACME-30", "done", { requester: "ada.admin" }));
    await c.afterEvent(closed("ACME-30"));
    expect(raised.map((e) => [e.subject.ticket, e.data["label"], e.data["tell"]])).toEqual([
      ["ACME-30", "parent ticket ACME-30 (Title of ACME-30)", ["ada.admin"]],
    ]);

    expect(raised[0]!.data).toMatchObject({
      done: [{ ticket: "ACME-30" }, { ticket: "ACME-31" }],
      canceled: [{ ticket: "ACME-32" }],
      people: [],
    });

    expect(raised[0]!.data["usage"]).toBeUndefined();

    // A sub-ticket closing after the parent closed finishes it too, on the parent.
    put(
      rec("ACME-50", "done"),
      rec("ACME-51", "done", { parent: "ACME-50" }),
      rec("ACME-52", "done", { parent: "ACME-50" }),
    );

    await c.afterEvent(closed("ACME-52"));
    expect(raised.map((e) => [e.subject.ticket, e.data["tell"]])).toEqual([
      ["ACME-30", ["ada.admin"]],
      ["ACME-50", []],
    ]);
  });

  it("leaves a parent in a milestone to the milestone, and a ticket with no sub-tickets alone", async () => {
    put(
      rec("ACME-30", "done", { initiative: CHECKOUT }),
      rec("ACME-31", "done", { parent: "ACME-30", initiative: CHECKOUT }),
      rec("ACME-60", "done"),
    );

    const c = initiatives();
    await c.afterEvent(closed("ACME-31"));
    expect(raised.map((e) => e.data["label"])).toEqual(["milestone Checkout (7)"]);

    await c.afterEvent(closed("ACME-60"));
    expect(raised).toHaveLength(1);
  });

  it("raises once for a set of tickets, across restarts, and again once a ticket is added and closed", async () => {
    put(rec("ACME-21", "done", { initiative: CHECKOUT }));
    await initiatives().afterEvent(closed("ACME-21"));
    await initiatives().afterEvent(closed("ACME-21"));
    expect(raised).toHaveLength(1);

    put(rec("ACME-24", "done", { initiative: CHECKOUT }));
    await initiatives().afterEvent(closed("ACME-24"));
    expect(raised.map((e) => e.subject.ticket)).toEqual(["ACME-21", "ACME-24"]);
  });

  it("looks only at a ticket closed by someone trusted", async () => {
    put(rec("ACME-21", "done", { initiative: CHECKOUT }));
    await initiatives().afterEvent({ ...closed("ACME-21"), type: "ticket.moved" });
    await initiatives().afterEvent({ ...closed("ACME-21"), data: { untrusted: true } });
    expect(raised).toEqual([]);
  });
});
