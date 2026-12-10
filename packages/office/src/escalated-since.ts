import type { WorkItem } from "./store/types.js";
import type { WorkState } from "./workstate/index.js";

/**
 * When the ticket went to a human after the item was queued: it is blocked and assigned to a human, and the hand-back
 * that blocked it came after the item was queued (an escalation follows that hand-back). The hand-back's time, in the
 * office's time, or undefined. A round queued before it never takes the ticket back from the human (decision 0042).
 */
export function escalatedSinceQueued(
  workState: Pick<WorkState, "ticket" | "blockedAt">,
  ticket: string,
  item: Pick<WorkItem, "createdAt">,
): string | undefined {
  const rec = workState.ticket(ticket);
  if (rec?.status !== "blocked" || rec.assignee?.kind !== "human") {
    return undefined;
  }

  const at = workState.blockedAt(ticket);
  return at && Date.parse(at) > Date.parse(item.createdAt) ? at : undefined;
}
