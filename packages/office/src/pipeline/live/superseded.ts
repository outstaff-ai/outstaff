import { escalatedSinceQueued } from "#/escalated-since.js";
import type { Store, WorkItem } from "#/store/types.js";
import type { WorkState } from "#/workstate/index.js";
import { ITEM_WOKEN_SUBJECT } from "./wake.js";

/**
 * The rounds on a ticket that a later blocked hand-back answers: its assignment and a comment on it. A round on its pull
 * request (failing checks, review feedback, a rebase) is about the pull request, so it still runs, leaving the ticket
 * with the human.
 */
const ANSWERED_KINDS = new Set(["assigned", "ticket_comment"]);

/** The ticket of a round a later blocked hand-back answers, else undefined. */
const answeredTicket = (item: WorkItem): string | undefined =>
  item.subject?.type === "ticket" && ANSWERED_KINDS.has(item.kind) ? item.subject.ref : undefined;

/** When a wake last queued or joined the item, in the office's time; its creation for one queued before it was noted. */
const wokenAt = async (store: Pick<Store, "getSubject">, item: WorkItem): Promise<string> =>
  ((await store.getSubject(ITEM_WOKEN_SUBJECT, item.id))?.data as { at?: string } | undefined)
    ?.at ?? item.createdAt;

/**
 * Why a queued round on a ticket must not start: the ticket went to a human, blocked, after the round was queued, and
 * nothing new came for the round since the hand-back that blocked it. That hand-back answered what the round carries, and
 * the human's answer wakes the agent again. Undefined when the round may start; its start then leaves the ticket with
 * the human (`start_marks_active`).
 */
export async function supersededByEscalation(
  deps: { store: Pick<Store, "getSubject">; workState: Pick<WorkState, "ticket" | "blockedAt"> },
  item: WorkItem,
): Promise<string | undefined> {
  const ticket = answeredTicket(item);
  const at = ticket ? escalatedSinceQueued(deps.workState, ticket, item) : undefined;
  if (!ticket || !at || Date.parse(await wokenAt(deps.store, item)) > Date.parse(at)) {
    return undefined;
  }

  // Blocked and with a human, or `at` would be undefined.
  const human = deps.workState.ticket(ticket)!.assignee!.id;
  return `Dropped as superseded: ${ticket} was handed back as blocked at ${at}, after this work was queued, and is with ${human} now; nothing new came for this work since. Their answer wakes the agent again.`;
}
