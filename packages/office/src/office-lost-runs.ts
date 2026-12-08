import { itemTicket } from "./item-ticket.js";
import type { Store, WorkItem } from "./store/types.js";
import type { WorkState } from "./workstate/index.js";

/** The ticket statuses in which work blocked for lost runs is still the agent's to do. */
const IN_FLIGHT = new Set(["active", "review"]);

/**
 * Whether an item blocked for lost runs may be retried by itself: its ticket is still active (or in review) and
 * assigned to the item's agent. A human who moved the ticket on or gave it to someone else decided otherwise. Work
 * without a ticket, or on a ticket the office does not know, may.
 */
export const stillTheirs =
  (store: Pick<Store, "getSubject">, workState: Pick<WorkState, "ticket">) =>
  async (item: WorkItem): Promise<boolean> => {
    const key = await itemTicket(store, item);
    const ticket = key ? workState.ticket(key) : undefined;
    if (!ticket?.status) {
      return true;
    }

    return IN_FLIGHT.has(ticket.status) && ticket.assignee?.id === item.person;
  };
