import type { AgentStart } from "@outstaff/protocol";
import type { Run, WorkItem } from "#/store/types.js";
import type { SchedulerDeps } from "./checks.types.js";
import { readLost, readStart, recordStart, writeLost } from "./lost-record.js";
import type { LostRecord } from "./lost.types.js";
import { lostBackoffMs, trailingStale } from "./policy.js";
import type { AbandonResult, BlockNotice } from "./types.js";

/** Why a run was lost, for its outcome: the agent went silent, or came back without it. */
type LostOutcome = "stale" | "abandoned";

/** The words of a block for lost runs: how many, the last cause, and how the item comes back. */
export function lostBlockText(losses: number, cause: string, quietMinutes: number): string {
  const quiet = quietMinutes > 0 ? `, or after ${quietMinutes} minutes with no restart` : "";
  return `Runs lost ${losses} times in a row; the last: ${cause} It is retried by itself when the agent's container is redeployed${quiet}. To retry it now, ask the agent in chat to pick it up again.`;
}

/**
 * Queues a blocked item again with a clean count: no failures, no backoff, no loop-guard count, and the runs it lost
 * before no longer count. Its session, worktree and journal stay.
 */
export async function unblockItem(
  deps: Pick<SchedulerDeps, "store" | "clock">,
  item: WorkItem,
  journal: string,
): Promise<WorkItem> {
  const { store, clock } = deps;
  await store.clearLoopGuard(item.id);
  const queued = await store.updateItem(item.id, {
    status: "queued",
    failures: 0,
    notBefore: null,
  });

  await store.appendJournal(item.id, "scheduler", journal);
  const lost = await readLost(store, item.id);
  if (lost) {
    await writeLost(store, item.id, {
      ...lost,
      blocked: false,
      retriedAt: clock.now().toISOString(),
    });
  }

  return queued;
}

/** Blocks an item for its lost runs and records it, so a redeploy or a quiet period retries it. */
async function blockLost(
  deps: SchedulerDeps,
  item: WorkItem,
  losses: number,
  cause: string,
  prior: LostRecord | undefined,
): Promise<BlockNotice> {
  const { store, clock, lost } = deps;
  const deployment = (await readStart(store, item.person))?.deployment;
  const blocked = await deps.checks.blockItem(
    item,
    lostBlockText(losses, cause, lost.quiet_minutes),
    "lost",
  );

  await writeLost(store, item.id, {
    blocked: true,
    blockedAt: clock.now().toISOString(),
    losses,
    cause,
    deployment,
    // Retried once per deployment after a quiet period: a block under the same one does not get it again.
    quietRetried: prior?.deployment === deployment && prior !== undefined && prior.quietRetried,
    ...(prior?.retriedAt ? { retriedAt: prior.retriedAt } : {}),
  });

  return { ...blocked, lost: { losses, cause, quietMinutes: lost.quiet_minutes } };
}

/**
 * The item's run was lost: its agent restarted without it, or went silent. The run ends with that outcome, and the
 * item goes back to the queue with its session and worktree, offered again after a backoff; the
 * `scheduler.lost_runs.max_losses`-th loss in a row since the item last ran well or was retried blocks it instead.
 */
export async function loseRun(
  deps: SchedulerDeps,
  item: WorkItem,
  run: Run,
  outcome: LostOutcome,
  cause: string,
): Promise<AbandonResult> {
  const { store, clock, log, lost } = deps;
  await store.finishRun(run.id, { outcome, error: cause });
  const prior = await readLost(store, item.id);
  const since = prior?.retriedAt;
  const runs = (await store.listRuns(item.id)).filter((r) => !since || r.startedAt >= since);
  const losses = trailingStale(runs.map((r) => r.outcome));
  if (losses >= lost.max_losses) {
    const blocked = await blockLost(deps, item, losses, cause, prior);
    return { item: blocked.item, blocked };
  }

  const notBefore = new Date(clock.now().getTime() + lostBackoffMs(losses, lost)).toISOString();
  const queued = await store.updateItem(item.id, { status: "queued", notBefore });
  await store.appendJournal(
    item.id,
    "scheduler",
    `Run lost (${losses} of ${lost.max_losses} in a row blocks it): ${cause} Offered again after ${notBefore}.`,
  );

  log.warn("work item requeued after a lost run", {
    item: item.id,
    person: item.person,
    losses,
    notBefore,
    cause,
  });

  return { item: queued };
}

/** Whether the item, blocked for lost runs, may run again: its ticket is still open and its agent's. */
const stillTheirs = async (deps: SchedulerDeps, item: WorkItem) =>
  (await deps.stillTheirs?.(item)) ?? true;

/** Retries an item blocked for lost runs because the cause may have changed. */
async function retryLost(deps: SchedulerDeps, item: WorkItem, why: string) {
  deps.log.info("retrying work blocked for lost runs", {
    item: item.id,
    person: item.person,
    why,
  });

  return unblockItem(deps, item, `Retried by itself after its lost runs: ${why}.`);
}

/**
 * A start of the person's agent (`hello.start`): recorded once per process, and when its container was redeployed
 * since an item was blocked for lost runs, that item is retried, once per deployment, while its ticket is still open
 * and the agent's. Returns the items retried.
 */
export async function agentStarted(
  deps: SchedulerDeps,
  person: string,
  start: AgentStart,
): Promise<WorkItem[]> {
  const { store } = deps;
  if (await recordStart(store, person, start)) {
    deps.log.info("agent started", {
      person,
      deployment: start.deployment,
      ...(start.lastExit ? { lastExit: start.lastExit.reason } : {}),
    });
  }

  const retried: WorkItem[] = [];
  for (const item of await store.listItems({ person, status: "blocked" })) {
    const record = await readLost(store, item.id);
    if (record?.blocked && record.deployment !== start.deployment) {
      if (await stillTheirs(deps, item)) {
        retried.push(await retryLost(deps, item, "the agent's container was redeployed"));
      }
    }
  }

  return retried;
}

/** Whether the quiet period of an item blocked for lost runs is over: no restart of its agent since, for long enough. */
async function quietOver(deps: SchedulerDeps, item: WorkItem, record: LostRecord) {
  const restartedAt = (await readStart(deps.store, item.person))?.restartedAt;
  const since = Math.max(Date.parse(record.blockedAt), restartedAt ? Date.parse(restartedAt) : 0);
  return deps.clock.now().getTime() - since >= deps.lost.quiet_minutes * 60_000;
}

/**
 * The sweep of items blocked for lost runs: one whose agent had no restart for `scheduler.lost_runs.quiet_minutes`
 * since it was blocked is retried, once per deployment of the agent's container, while its ticket is still open and
 * the agent's. Returns the items retried.
 */
export async function sweepLost(deps: SchedulerDeps): Promise<WorkItem[]> {
  const { store, lost } = deps;
  const retried: WorkItem[] = [];
  if (lost.quiet_minutes === 0) {
    return retried;
  }

  for (const item of await store.listItems({ status: "blocked" })) {
    const record = await readLost(store, item.id);
    if (!record?.blocked || record.quietRetried || !(await quietOver(deps, item, record))) {
      continue;
    }

    if (await stillTheirs(deps, item)) {
      await writeLost(store, item.id, { ...record, quietRetried: true });
      const why = `no restart of the agent for ${lost.quiet_minutes} minutes`;
      retried.push(await retryLost(deps, item, why));
    }
  }

  return retried;
}
