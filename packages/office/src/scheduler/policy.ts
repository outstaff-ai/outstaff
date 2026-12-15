import { PEER_REVIEW_KINDS } from "@outstaff/core";
import type { WorkItem, WorkItemTrigger } from "#/store/types.js";
import type { LostRunPolicy } from "./lost.types.js";
import type {
  LoopGuardVerdict,
  MoveTarget,
  QueuePlacement,
  RetryPolicy,
  RunBlock,
  UsageThresholds,
  UsageWindow,
} from "./policy.types.js";

// Pure scheduling policy. Nothing here touches the store or the clock.

/**
 * The queue's groups, most urgent first: chat with a human, other human actions, work in flight, new work, schedules.
 * A human's item goes by who caused it, so a human can always redirect an agent; an agent's or the office's goes by what
 * the work is (`IN_FLIGHT_KINDS`), so work already started is finished before new work starts.
 */
export const PRIORITY = {
  humanChat: 0,
  human: 10,
  inFlight: 40,
  newWork: 60,
  schedule: 80,
} as const;

export const CHAT_KIND = "chat";

/** The round that tells an agent a ticket it was working on was closed; it is queued when a stop finds the work running. */
export const TICKET_CLOSED_KIND = "ticket_closed";

/**
 * Work that exists to react to a closed ticket or a merged pull request, so a close never drops it: the notice round a
 * stop queues, the PM's round on a finished initiative, feedback on a merged pull request, its failed merge checks, and
 * the step its agent takes once it merged.
 */
export const REACTS_TO_CLOSE: ReadonlySet<string> = new Set([
  TICKET_CLOSED_KIND,
  "initiative_done",
  "merged_feedback",
  "merge_checks_failed",
  "merged",
]);

/** A merge is decided on its own: one runs per repository at a time, and only merge wakes fold into it. */
export const MERGE_KIND = "merge";

/**
 * Work in flight: peer work, which a teammate's started work waits on (a review or re-review of their pull request, an
 * answer to their question, the PM's round on their blocked ticket), and the agent's rounds on its own pull requests
 * (failing checks, review feedback, a rebase, a merge, failed merge checks, feedback after the merge, the step that
 * follows the merge), and the notice
 * that a ticket it was working on was closed. Any other kind is new work: a ticket to start or resume, a mention or a
 * comment, a comment on a document, a finished initiative, the board sweep.
 */
export const IN_FLIGHT_KINDS: ReadonlySet<string> = new Set([
  ...PEER_REVIEW_KINDS,
  "question",
  "unblock",
  "ci_failed",
  "review_feedback",
  "rebase",
  MERGE_KIND,
  "merge_checks_failed",
  "merged_feedback",
  "merged",
  TICKET_CLOSED_KIND,
]);

/**
 * The kinds of wake that give the agent the ticket to work on: assigned to it (or moved to active, or its next ready
 * ticket), and unblocked for it.
 */
const WORK_KINDS = new Set(["assigned", "unblocked"]);

/** The kinds of wake that only talk about the ticket: a mention of the agent, or a comment on it. */
const TALK_KINDS = new Set(["asked", "ticket_comment"]);

/**
 * Whether a wake of `kind` wins over one of `other` when the two fold into one run: a wake that gives the agent the
 * ticket to work on wins over a mention or a comment on it, so the run is the work, with the other's feedback. Any
 * other pair folds as before: the first kind, with both instructions.
 */
export const outranks = (kind: string, other: string): boolean =>
  WORK_KINDS.has(kind) && TALK_KINDS.has(other);

/**
 * The repository a merge item decides on, from its pull request subject (`<repository>#<number>`); undefined for any
 * other item. One merge runs per repository at a time.
 */
export function mergeRepo(item: Pick<WorkItem, "kind" | "subject">): string | undefined {
  const ref = item.kind === MERGE_KIND && item.subject?.type === "pr" ? item.subject.ref : "";
  const at = ref.lastIndexOf("#");
  return at > 0 ? ref.slice(0, at).toLowerCase() : undefined;
}

export const HOUR_MS = 60 * 60 * 1000;

/**
 * The group a new item queues in: a human's by trigger (chat ahead of the rest), a schedule's last, and an agent's or
 * the office's by kind, work in flight ahead of new work, whichever of the two queued it.
 */
export function priorityFor(trigger: WorkItemTrigger, kind: string): number {
  switch (trigger) {
    case "human":
      return kind === CHAT_KIND ? PRIORITY.humanChat : PRIORITY.human;
    case "schedule":
      return PRIORITY.schedule;
    case "agent":
    case "automation":
      return IN_FLIGHT_KINDS.has(kind) ? PRIORITY.inFlight : PRIORITY.newWork;
  }
}

type Orderable = Pick<WorkItem, "id" | "priority" | "position" | "createdAt">;

/** Lower priority number first; within a group explicit position, then age, then id. */
export function compareQueue(a: Orderable, b: Orderable): number {
  return (
    a.priority - b.priority ||
    a.position - b.position ||
    (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

export function orderQueue<T extends Orderable>(items: readonly T[]): T[] {
  return items.toSorted(compareQueue);
}

/** Where the moved item goes among the other queued items. */
function moveIndex(rest: readonly Orderable[], itemId: string, target: MoveTarget): number {
  if ("last" in target) {
    return rest.length;
  }

  const anchorId = "before" in target ? target.before : target.after;
  if (anchorId === itemId) {
    throw new Error("cannot move a work item relative to itself");
  }

  const at = rest.findIndex((i) => i.id === anchorId);
  if (at < 0) {
    throw new Error(`work item ${anchorId} is not in the same queue`);
  }

  return "before" in target ? at : at + 1;
}

/** The moved item's priority class, kept between the classes of its new neighbours. */
function clampPriority(priority: number, prev?: Orderable, next?: Orderable): number {
  const atLeast = prev ? Math.max(priority, prev.priority) : priority;
  return next ? Math.min(atLeast, next.priority) : atLeast;
}

/**
 * Plans an explicit move inside one person's queued items. Returns the new
 * priority and position of every item, renumbered 1..n in the new order.
 * The moved item keeps its priority class unless that would keep it on the
 * wrong side of its new neighbours; then it takes the nearest class.
 */
export function planMove(
  queue: readonly Orderable[],
  itemId: string,
  target: MoveTarget,
): QueuePlacement[] {
  const ordered = orderQueue(queue);
  const moved = ordered.find((i) => i.id === itemId);
  if (!moved) {
    throw new Error(`work item ${itemId} is not queued`);
  }

  const rest = ordered.filter((i) => i.id !== itemId);
  const index = moveIndex(rest, itemId, target);
  const priority = clampPriority(moved.priority, rest[index - 1], rest[index]);
  const result = [...rest.slice(0, index), { ...moved, priority }, ...rest.slice(index)];
  return result.map((i, n) => ({ id: i.id, priority: i.priority, position: n + 1 }));
}

/** Only agent- and automation-triggered runs are limited; humans never are. */
export function isLoopGuarded(trigger: WorkItemTrigger): boolean {
  return trigger === "agent" || trigger === "automation";
}

export function loopGuardVerdict(
  trigger: WorkItemTrigger,
  runsInWindow: number,
  maxRunsPerHour: number,
): LoopGuardVerdict {
  if (!isLoopGuarded(trigger) || runsInWindow < maxRunsPerHour) {
    return { tripped: false };
  }

  return {
    tripped: true,
    reason: `Loop guard: ${runsInWindow} ${trigger}-triggered runs in the last hour (limit ${maxRunsPerHour}). Blocked until a human unblocks it.`,
  };
}

export function peakWindow<T extends UsageWindow>(windows: readonly T[]): T | undefined {
  let peak: T | undefined;
  for (const w of windows) {
    if (!peak || w.utilization > peak.utilization) {
      peak = w;
    }
  }

  return peak;
}

const pct = (n: number) => `${Math.round(n * 100)}%`;

/**
 * Humans are always answered. Above `pause_automatic_at` only human-triggered
 * work runs; above `defer_scheduled_at` scheduled work waits.
 */
export function usageVerdict(
  trigger: WorkItemTrigger,
  windows: readonly UsageWindow[],
  thresholds: UsageThresholds,
): RunBlock | null {
  const peak = peakWindow(windows);
  if (trigger === "human" || !peak) {
    return null;
  }

  if (peak.utilization >= thresholds.pause_automatic_at) {
    return {
      code: "usage_pause",
      reason: `Usage ${pct(peak.utilization)} of the ${peak.name} limit (pause threshold ${pct(thresholds.pause_automatic_at)}): only human-triggered work runs.`,
    };
  }

  if (trigger === "schedule" && peak.utilization >= thresholds.defer_scheduled_at) {
    return {
      code: "usage_defer",
      reason: `Usage ${pct(peak.utilization)} of the ${peak.name} limit (defer threshold ${pct(thresholds.defer_scheduled_at)}): scheduled work waits.`,
    };
  }

  return null;
}

/** Whether an active item went `staleMs` without a heartbeat: its run is lost (or its offer was never taken). */
export function isStale(input: { lastActivity: Date; now: Date; staleMs: number }): boolean {
  return input.now.getTime() - input.lastActivity.getTime() >= input.staleMs;
}

/** Runs that ended with no word from the agent: it went silent, or reconnected without the run. */
const UNHEARD = new Set(["stale", "abandoned"]);

/** Number of consecutive stale or abandoned runs at the end of an item's run history (oldest first). */
export function trailingStale(outcomes: readonly (string | null)[]): number {
  let n = 0;
  for (let i = outcomes.length - 1; i >= 0; i--) {
    const outcome = outcomes[i];
    if (!outcome || !UNHEARD.has(outcome)) {
      // The currently open run has no outcome yet and does not break the streak.
      if (outcome === null && i === outcomes.length - 1) {
        continue;
      }

      break;
    }

    n++;
  }

  return n;
}

/** Wait after the n-th lost run in a row (n >= 1): the n-th entry of the backoff, the last one past its end. */
export function lostBackoffMs(losses: number, policy: Pick<LostRunPolicy, "backoff_seconds">) {
  const waits = policy.backoff_seconds;
  return (waits[Math.min(Math.max(losses, 1), waits.length) - 1] ?? 0) * 1000;
}

export const DEFAULT_RETRY: RetryPolicy = { base_minutes: 1, cap_minutes: 30, max_failures: 3 };

/** Wait after the n-th consecutive failure (n >= 1): base * 2^(n-1), at most the cap. */
export function backoffMs(
  failures: number,
  retry: Pick<RetryPolicy, "base_minutes" | "cap_minutes">,
) {
  const minutes = Math.min(retry.base_minutes * 2 ** Math.max(0, failures - 1), retry.cap_minutes);
  return minutes * 60_000;
}
