import type { Tracker } from "@outstaff/core";
import type { Offer } from "#/office-client/index.js";
import { anyBlocked } from "./blocked.js";
import { resumedTicket } from "./still-blocked.js";
import { CHAT_KIND } from "./work-setup.js";
import type { WorkerContext } from "./loop.types.js";
import type { HandBackStatus, ItemRun } from "./work.types.js";

const offeredTickets = (offer: Offer) =>
  new Set(offer.context.subjects.filter((x) => x.type === "ticket").map((x) => x.ref));

/** The status the agent last moved one of the item's tickets to (any ticket, when the item names none). */
function lastMovedStatus(moved: Map<string, string>, offered: Set<string>): string | undefined {
  const last = [...moved].filter(([k]) => offered.size === 0 || offered.has(k)).at(-1);

  return last?.[1];
}

/** Whether a ticket of the item that the agent did not move is blocked in the tracker. */
const untouchedBlocked = (
  tracker: Tracker | undefined,
  offered: Set<string>,
  moved: Map<string, string>,
) =>
  anyBlocked(
    tracker,
    [...offered].filter((k) => !moved.has(k)),
  );

/**
 * Work on a teammate's blocked ticket: it is blocked when the round starts and stays so until the teammate picks it up
 * again, so only the agent moving it to blocked makes the hand-back blocked.
 */
const ON_BLOCKED_WORK = new Set(["unblock", "reconcile"]);

/**
 * A silent hand-back in a round that resumes a ticket the agent blocked, which its start left alone (a comment that
 * asks nothing on a ticket blocked on the human, say): it stays silent, leaving the ticket blocked with whom it is.
 */
const silentOnBlocked = (offer: Offer, item: ItemRun["item"]) =>
  item.declared() === "silent" && resumedTicket(offer) !== undefined;

/** Whether a ticket blocked in the tracker that the agent did not move makes the hand-back blocked. */
const untouchedCounts = (offer: Offer, item: ItemRun["item"]) =>
  !ON_BLOCKED_WORK.has(offer.workItem.kind) && !silentOnBlocked(offer, item);

/**
 * What a finished run is handed back as. An open question makes it wait, except in a chat session: its reply goes to
 * the requester now, and the answer comes back in a follow-up chat round in the same thread. A ticket the agent left blocked, or a ticket
 * that is blocked in the tracker at the end of a run that moved nothing, was not got past: a blocked hand-back,
 * whatever the final message says, unless it was said silent in a round that resumes a ticket the agent blocked. A round to unblock a
 * teammate's ticket counts only the agent's own move.
 */
export async function handBackStatus(
  { opts, log }: WorkerContext,
  { offer, item }: ItemRun,
): Promise<HandBackStatus> {
  if (item.declared() === "blocked") {
    return "blocked";
  }

  if (item.asked() && offer.workItem.kind !== CHAT_KIND) {
    return "waiting";
  }

  const offered = offeredTickets(offer);
  const last = lastMovedStatus(item.moved, offered);
  const workItemId = offer.workItem.id;
  if (last === "blocked") {
    log.warn("the agent left its ticket blocked; handing back as blocked", { workItemId });
    return "blocked";
  }

  if (
    last === undefined &&
    untouchedCounts(offer, item) &&
    (await untouchedBlocked(opts.env.tracker, offered, item.moved))
  ) {
    log.warn("the agent left its blocked ticket blocked; handing back as blocked", { workItemId });
    return "blocked";
  }

  return "done";
}
