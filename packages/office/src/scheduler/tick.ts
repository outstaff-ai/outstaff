import type { WorkItem } from "#/store/types.js";
import type { SchedulerDeps } from "./checks.types.js";
import { loseRun, sweepLost } from "./lost.js";
import { isStale } from "./policy.js";
import type { TickResult } from "./types.js";

const minutesOf = (ms: number) => Math.round(ms / 60_000);

/** An offer nobody accepted in time goes back to the queue; it was no run, so nothing is lost. */
async function requeueOffer(deps: SchedulerDeps, item: WorkItem) {
  const requeued = await deps.store.updateItem(item.id, { status: "queued" });
  await deps.store.appendJournal(item.id, "scheduler", "Offer was not accepted in time; requeued.");
  deps.log.warn("stale offer requeued", { item: item.id });
  return requeued;
}

/** Active items without a heartbeat: a run its agent went silent on is lost, an offer nobody took is requeued. */
async function sweepStale(deps: SchedulerDeps, result: TickResult) {
  const { store, clock, staleMs } = deps;
  const now = clock.now();
  for (const item of await store.listItems({ status: "active" })) {
    if (!isStale({ lastActivity: new Date(item.updatedAt), now, staleMs })) {
      continue;
    }

    const run = await deps.checks.openRun(item.id);
    if (!run) {
      result.retried.push(await requeueOffer(deps, item));
      continue;
    }

    const cause = `the agent sent no heartbeat for ${minutesOf(staleMs)} minutes.`;
    const lost = await loseRun(deps, item, run, "stale", cause);
    if (lost.blocked) {
      result.blocked.push(lost.blocked);
    } else {
      result.retried.push(lost.item);
    }
  }
}

/** Backoff that ran out: clear it so the person is told there is work again. */
async function releaseBackoffs(deps: SchedulerDeps, result: TickResult) {
  for (const item of await deps.store.listItems({ status: "queued" })) {
    if (item.notBefore !== null && !deps.checks.backingOff(item)) {
      result.released.push(await deps.store.updateItem(item.id, { notBefore: null }));
    }
  }
}

/** Surface loop-guard trips even when nobody asks for the item. */
async function sweepLoopGuard(deps: SchedulerDeps, result: TickResult) {
  const { guardTripped, blockItem, queuedOf } = deps.checks;
  const people = new Set((await deps.store.listItems({ status: "queued" })).map((i) => i.person));
  for (const person of people) {
    for (const item of await queuedOf(person)) {
      const tripped = await guardTripped(item);
      if (tripped) {
        result.blocked.push(await blockItem(item, tripped, "loop_guard"));
      }
    }
  }
}

/** Housekeeping: stale runs, ran-out backoffs, a loop-guard sweep and the quiet retry of work blocked for lost runs. */
export async function runTick(deps: SchedulerDeps): Promise<TickResult> {
  const result: TickResult = { retried: [], released: [], blocked: [] };
  await sweepStale(deps, result);
  await releaseBackoffs(deps, result);
  await sweepLoopGuard(deps, result);
  result.retried.push(...(await sweepLost(deps)));
  return result;
}
