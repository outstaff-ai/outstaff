import type { PipelineEvent } from "@outstaff/policy";
import { itemTicket } from "#/item-ticket.js";
import type { WorkItem } from "#/store/types.js";
import { closeMootBlocked } from "#/workstate/index.js";
import type { LiveOptions } from "./live.types.js";

/** The events that close a subject: a pull request merged or closed, a ticket done or canceled. */
const CLOSES = new Set(["pr.merged", "pr.closed", "ticket.closed"]);

/**
 * Closes the blocked work an event made moot, whoever closed its subject (a human, an agent, an automation or someone
 * unknown) and whatever the policies decided: the blocked items on the event's pull request, and on its ticket and
 * the ticket's other pull requests, once they are closed. The work state reflects the event before it is judged, so
 * its records say what closed. Queued and running work is the policies' (`closed_stops_work`).
 */
export function closeBlockedOn(
  event: PipelineEvent,
  opts: Pick<LiveOptions, "store" | "workState" | "logger">,
): Promise<string[]> {
  if (!CLOSES.has(event.type)) {
    return Promise.resolve([]);
  }

  const { pr, ticket } = event.subject;
  const prRef = pr ? opts.workState.prSubject(pr) : undefined;
  const about = async (item: WorkItem) =>
    (item.subject?.type === "pr" && item.subject.ref === prRef) ||
    (ticket !== undefined && (await itemTicket(opts.store, item)) === ticket);

  return closeMootBlocked(opts, { about });
}
