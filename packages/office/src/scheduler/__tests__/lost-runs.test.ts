import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TeamConfig } from "@outstaff/core";
import type { AgentStart } from "@outstaff/protocol";
import { manualClock } from "#/clock.js";
import type { ManualClock } from "#/types.js";
import { openStore } from "#/store/open.js";
import type { Store, WorkItem } from "#/store/types.js";
import { createScheduler } from "#/scheduler/scheduler.js";
import { readLost, readStart } from "#/scheduler/lost-record.js";
import type { Scheduler } from "#/scheduler/types.js";

const team = { policies: undefined } as unknown as Pick<TeamConfig, "policies">;
const lostRuns = { max_losses: 2, backoff_seconds: [30], quiet_minutes: 60 };

describe("lost runs", () => {
  let dir: string;
  let clock: ManualClock;
  let store: Store;
  let sched: Scheduler;
  let theirs: boolean;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "outstaff-lost-"));
    clock = manualClock();
    store = await openStore(`sqlite://${join(dir, "office.db")}`, { now: () => clock.now() });
    theirs = true;
    sched = createScheduler({
      store,
      team: { ...team, scheduler: { lost_runs: lostRuns } },
      clock,
      stillTheirs: async () => theirs,
    });
  });

  afterEach(async () => {
    sched.stop();
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const start = (deployment: string, oom = false): AgentStart => ({
    at: clock.now().toISOString(),
    deployment,
    ...(oom
      ? { lastExit: { at: clock.now().toISOString(), reason: "out of memory", oom: true } }
      : {}),
  });

  /** Runs the item and loses its run; the first loss waits out its backoff. */
  async function lose(item: WorkItem) {
    expect(await sched.markActive(item.id)).toMatchObject({ started: true });
    const lost = await sched.abandon(item.id, "the agent restarted.");
    clock.advance(30_000);
    return lost;
  }

  async function blockedItem(): Promise<WorkItem> {
    const item = await sched.enqueue({
      person: "sam",
      kind: "assigned",
      title: "a",
      trigger: "human",
    });

    await sched.agentStarted("sam", start("d1"));
    expect((await lose(item))?.blocked).toBeUndefined();
    const second = await lose(item);
    expect(second?.blocked).toMatchObject({ code: "lost", lost: { losses: 2, quietMinutes: 60 } });
    return item;
  }

  const status = async (id: string) => (await store.getItem(id))?.status;

  it("blocks on the configured loss and records the deployment it was blocked under", async () => {
    const item = await blockedItem();
    expect(await readLost(store, item.id)).toMatchObject({
      blocked: true,
      losses: 2,
      cause: "the agent restarted.",
      deployment: "d1",
      quietRetried: false,
    });
  });

  it("retries an item blocked for lost runs once its container is redeployed, with a fresh count", async () => {
    const item = await blockedItem();
    expect(await sched.agentStarted("sam", start("d1"))).toEqual([]);
    clock.advance(1000);
    const retried = await sched.agentStarted("sam", start("d2"));
    expect(retried.map((i) => i.id)).toEqual([item.id]);
    expect(await status(item.id)).toBe("queued");
    expect((await store.readJournal(item.id)).at(-1)?.text).toBe(
      "Retried by itself after its lost runs: the agent's container was redeployed.",
    );

    // The losses before the retry no longer count: one loss requeues, the next blocks.
    expect((await lose(item))?.blocked).toBeUndefined();
    expect((await lose(item))?.blocked?.code).toBe("lost");
    expect(await sched.agentStarted("sam", start("d2"))).toEqual([]);
  });

  it("leaves it blocked when its ticket moved on or went to someone else", async () => {
    const item = await blockedItem();
    theirs = false;
    expect(await sched.agentStarted("sam", start("d2"))).toEqual([]);
    clock.advance(61 * 60_000);
    expect((await sched.tick()).retried).toEqual([]);
    expect(await status(item.id)).toBe("blocked");
  });

  it("retries it once after a quiet period with no restart, and not again under the same deployment", async () => {
    const item = await blockedItem();
    clock.advance(30 * 60_000);
    // A restart after an unclean exit starts the quiet period again.
    await sched.agentStarted("sam", start("d1", true));
    expect((await readStart(store, "sam"))?.restartedAt).toBe(clock.now().toISOString());
    clock.advance(59 * 60_000);
    expect((await sched.tick()).retried).toEqual([]);

    clock.advance(60_000);
    expect((await sched.tick()).retried.map((i) => i.id)).toEqual([item.id]);
    expect((await store.readJournal(item.id)).at(-1)?.text).toBe(
      "Retried by itself after its lost runs: no restart of the agent for 60 minutes.",
    );

    await lose(item);
    expect((await lose(item))?.blocked?.code).toBe("lost");
    clock.advance(120 * 60_000);
    expect((await sched.tick()).retried).toEqual([]);
    expect(await readLost(store, item.id)).toMatchObject({ blocked: true, quietRetried: true });

    // A redeploy is a new change: it retries, and arms the quiet retry again.
    expect((await sched.agentStarted("sam", start("d2"))).map((i) => i.id)).toEqual([item.id]);
    await lose(item);
    await lose(item);
    expect(await readLost(store, item.id)).toMatchObject({ deployment: "d2", quietRetried: false });
  });

  it("starts a human's retry with a fresh count, and is no longer blocked for lost runs after it", async () => {
    const item = await blockedItem();
    expect(await sched.retry(item.id, { by: "dana", signal: "chat reply" })).not.toBeNull();
    expect(await readLost(store, item.id)).toMatchObject({ blocked: false });
    expect((await lose(item))?.blocked).toBeUndefined();
    await sched.block(item.id, "needs a decision");
    expect(await sched.agentStarted("sam", start("d3"))).toEqual([]);
  });

  it("records one start per process: a reconnect is no restart", async () => {
    await sched.agentStarted("sam", start("d1", true));
    const first = await readStart(store, "sam");
    clock.advance(1000);
    await sched.agentStarted("sam", { ...start("d1"), at: first!.at });
    expect(await readStart(store, "sam")).toEqual(first);
    await sched.agentStarted("sam", start("d1"));
    expect(await readStart(store, "sam")).toMatchObject({
      restartedAt: first!.restartedAt,
      at: clock.now().toISOString(),
    });
  });
});
