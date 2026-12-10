import { PEER_REVIEW_KINDS, statusAt, type CanonicalStatus, type Issue } from "@outstaff/core";
import type { Pickup, WorkstateCore } from "./core.types.js";
import { silencedAt } from "./silenced.js";
import type { ReadyTicket, TicketRecord } from "./types.js";

/**
 * Items that do not count as working on a ticket: answering a question on it, trying to unblock it, the PM's round on
 * the initiative it finished, a peer's review or re-review of its pull request.
 */
const NOT_WORK = new Set([
  "asked",
  "unblock",
  "initiative_done",
  "reconcile",
  "capacity",
  ...PEER_REVIEW_KINDS,
]);

const OPEN = new Set(["queued", "active", "waiting", "blocked"]);

export const pickupKey = (person: string, ticket: string): string => `${person}\n${ticket}`;

/** The status the ticket left at a change: the one it had, if the work state knew it. */
const left = (prev: TicketRecord | undefined): Pick<TicketRecord, "previousStatus"> =>
  prev?.status ? { previousStatus: prev.status } : {};

/** The status it had before, kept while it stays in its status. */
const kept = (prev: TicketRecord | undefined): Pick<TicketRecord, "previousStatus"> =>
  prev?.previousStatus ? { previousStatus: prev.previousStatus } : {};

/**
 * When the ticket entered `status`, and the status it had before: kept while the status stays, else `at`, when the
 * change happened. A move restarts it even when the status looks unchanged (the ticket left and came back between two
 * reads), but never back in time.
 */
export function statusSince(
  prev: TicketRecord | undefined,
  status: CanonicalStatus | undefined,
  at: string,
  moved = false,
): Pick<TicketRecord, "statusSince" | "previousStatus"> {
  if (!status) {
    return {};
  }

  const since = prev?.status === status ? prev.statusSince : undefined;
  return since && !(moved && Date.parse(at) > Date.parse(since))
    ? { statusSince: since, ...kept(prev) }
    : { statusSince: at, ...left(prev) };
}

/** The status the ticket had at a time (ISO-8601), as far as the work state saw. */
export const ticketStatusAt = (core: Pick<WorkstateCore, "tickets">, key: string, at: string) =>
  statusAt(core.tickets.get(key), at);

/** The fields a ticket takes from the tracker beyond its status: its priority, when the adapter has one. */
export const priorityOf = (issue: Issue): Pick<TicketRecord, "priority"> =>
  issue.priority === undefined ? {} : { priority: issue.priority };

const later = (a: string | undefined, b: string) => (a && Date.parse(a) > Date.parse(b) ? a : b);

/** Adds one work item to the person's work on its ticket. */
export function addPickup(
  pickups: Map<string, Pickup>,
  item: { person: string; kind: string; status: string; createdAt: string; updatedAt: string },
  ticket: string,
): void {
  if (NOT_WORK.has(item.kind) || item.status === "canceled") {
    return;
  }

  const key = pickupKey(item.person, ticket);
  const seen = pickups.get(key);
  pickups.set(key, {
    open: (seen?.open ?? false) || OPEN.has(item.status),
    at: later(seen?.at, item.createdAt),
    until: later(seen?.until, item.updatedAt),
  });
}

/**
 * The person worked on the ticket since it entered its status, or still has work open on it. A sub-ticket also counts
 * as picked up while the person's work on its parent went on after it entered its status: that work split the parent
 * and orders its sub-tickets, and the next one starts from the parent when one closes.
 */
function pickedUp(core: WorkstateCore, person: string, t: TicketRecord): boolean {
  const since = (at: string) => !t.statusSince || Date.parse(at) >= Date.parse(t.statusSince);
  const work = core.pickups.get(pickupKey(person, t.key));
  const parent = t.parent ? core.pickups.get(pickupKey(person, t.parent)) : undefined;
  return (
    (work !== undefined && (work.open || since(work.at))) ||
    (parent !== undefined && (parent.open || since(parent.until)))
  );
}

const readyFor = (person: string, t: TicketRecord): boolean =>
  t.status === "ready" && !t.goneAt && t.assignee?.kind === "agent" && t.assignee.id === person;

/** The person's silent hand-back on the ticket, or on the parent an idle pull would wake them on, still held. */
const silencedOf = (core: WorkstateCore, person: string, t: TicketRecord) =>
  silencedAt(core, t.key, person) ?? (t.parent ? silencedAt(core, t.parent, person) : undefined);

/** The ready tickets assigned to the person that it has not picked up yet, in no particular order. */
export function readyTickets(core: WorkstateCore, person: string): ReadyTicket[] {
  return [...core.tickets.values()]
    .filter((t) => readyFor(person, t) && !pickedUp(core, person, t))
    .map((t) => {
      const silenced = silencedOf(core, person, t);
      return {
        key: t.key,
        title: t.title,
        readyAt: t.statusSince ?? t.updatedAt,
        ...(t.priority === undefined ? {} : { priority: t.priority }),
        ...(silenced ? { silencedAt: silenced } : {}),
      };
    });
}
