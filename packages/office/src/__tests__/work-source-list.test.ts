import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TeamConfig } from "@outstaff/core";
import { manualClock } from "#/clock.js";
import type { ManualClock } from "#/types.js";
import { createScheduler } from "#/scheduler/index.js";
import { openStore } from "#/store/open.js";
import type { Store } from "#/store/types.js";
import { schedulerWorkSource } from "#/work-source.js";

const team = {
  people: [],
  policies: {
    agent_loop_guard: { max_runs_per_subject_per_hour: 12 },
    usage: { defer_scheduled_at: 0.85, pause_automatic_at: 0.95 },
    retry: { base_minutes: 1, cap_minutes: 30, max_failures: 2 },
  },
} as unknown as Pick<TeamConfig, "people" | "humans" | "policies">;

describe("work source: the work list", () => {
  let store: Store;
  let clock: ManualClock;

  beforeEach(async () => {
    clock = manualClock();
    store = await openStore("sqlite://:memory:", { now: () => clock.now() });
  });

  afterEach(async () => {
    await store.close();
  });

  it("lists what runs, the queue in the scheduler's order, then what waits and what is blocked, with why and since when", async () => {
    const scheduler = createScheduler({ store, team, clock });
    const source = schedulerWorkSource({ scheduler, store, team });
    const enqueue = (title: string) =>
      scheduler.enqueue({ person: "ann", kind: "task", title, trigger: "human" });

    const round = async (title: string) => {
      await enqueue(title);
      const id = (await source.next("ann"))!.workItem.id;
      await source.accept("ann", id, { runtime: "claude", level: "mid", model: "sonnet" });
      return id;
    };

    const blocked = await round("invoices");
    const blockedAt = clock.now().toISOString();
    await source.handBack("ann", blocked, {
      summary: "Needs the tax rules from a human.\n\nThe ticket says nothing about them.",
      links: [],
      status: "blocked",
    });

    clock.advance(60_000);
    const waiting = await round("payments");
    const waitingAt = clock.now().toISOString();
    await source.handBack("ann", waiting, {
      summary: "Asked the architect which gateway to use.",
      links: [],
      status: "waiting",
    });

    clock.advance(60_000);
    const running = await round("checkout");
    clock.advance(60_000);
    const older = await enqueue("cart");
    clock.advance(60_000);
    const newer = await enqueue("search");
    // The queue's own order, not the order the items were made in: the newer one is moved ahead.
    await scheduler.move(newer.id, { before: older.id });

    const list = await source.list("ann", {});
    expect(list.map((i) => [i.id, i.status])).toEqual([
      [running, "active"],
      [newer.id, "queued"],
      [older.id, "queued"],
      [waiting, "waiting"],
      [blocked, "blocked"],
    ]);

    expect(list[3]).toMatchObject({
      since: waitingAt,
      why: "Asked the architect which gateway to use.",
    });

    expect(list[4]).toMatchObject({
      since: blockedAt,
      why: "Needs the tax rules from a human.",
    });

    expect(list.slice(0, 3).some((i) => "since" in i || "why" in i)).toBe(false);
  });

  it("lists work in flight ahead of new work in the queue, as the scheduler runs it", async () => {
    const scheduler = createScheduler({ store, team, clock });
    const source = schedulerWorkSource({ scheduler, store, team });
    const fresh = await scheduler.enqueue({
      person: "ann",
      kind: "assigned",
      title: "ACME-2 search",
      trigger: "automation",
    });

    clock.advance(60_000);
    const review = await scheduler.enqueue({
      person: "ann",
      kind: "review_feedback",
      title: "review feedback on PR #4",
      trigger: "automation",
    });

    const list = await source.list("ann", {});
    expect(list.map((i) => i.id)).toEqual([review.id, fresh.id]);
  });
});
