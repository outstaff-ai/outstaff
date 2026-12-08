import type { WorkItem } from "#/store/types.js";
import { orderQueue } from "./policy.js";

/** Open statuses in the order a work list gives them: what runs, the queue, what waits, what is blocked. */
const OPEN: readonly WorkItem["status"][] = ["active", "queued", "waiting", "blocked"];

/**
 * A person's open items in the order the office runs them: the running ones, then the queue in the scheduler's
 * order, then the waiting ones and the blocked ones. Items of any other status are left out.
 */
export function orderOpen<T extends WorkItem>(items: readonly T[]): T[] {
  return orderQueue(items.filter((i) => OPEN.includes(i.status))).toSorted(
    (a, b) => OPEN.indexOf(a.status) - OPEN.indexOf(b.status),
  );
}
