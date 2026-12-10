import { PEER_REVIEW_KINDS } from "@outstaff/core";
import type { WorkItem } from "#/store/index.js";
import type { TicketWork } from "./core.types.js";
import { isTerminal } from "./derive.js";
import type { TicketRecord } from "./types.js";

/**
 * Answering a question on a ticket, trying to unblock it, the PM's round on the initiative it finished, or a peer's review or
 * re-review of its pull request, is not working on it.
 */
const NOT_WORK = new Set([
  "asked",
  "unblock",
  "initiative_done",
  "reconcile",
  "capacity",
  ...PEER_REVIEW_KINDS,
]);

/** Whether an item of this kind works on its ticket. */
export const worksOnTicket = (kind: string) => !NOT_WORK.has(kind);

const time = (at: string) => Date.parse(at);

/** One agent's item on a ticket, as the rounds and the blocked agent are read from it; none before it is offered. */
export const ticketWork = (item: WorkItem): TicketWork | undefined =>
  item.status === "queued"
    ? undefined
    : {
        person: item.person,
        kind: item.kind,
        status: item.status,
        from: item.createdAt,
        to: item.updatedAt,
      };

/**
 * How far apart the tracker's clock and the office's may be. A round's times are the office's and a comment's time is
 * the tracker's, so a comment this close to a round's start or end is taken as the round's own: a missed wake can be
 * recovered, a loop of agents waking each other cannot.
 */
export const CLOCK_SKEW_MS = 1_000;

/**
 * Whether the agent had a round on the ticket under way at `at`, a time the tracker reported: an active round has not
 * ended yet, and either end is widened by the clock skew.
 */
export function inRound(work: readonly TicketWork[], person: string, at: string): boolean {
  const t = time(at);
  return work.some(
    (w) =>
      w.person === person &&
      time(w.from) - CLOCK_SKEW_MS <= t &&
      (w.status === "active" || t <= time(w.to) + CLOCK_SKEW_MS),
  );
}

/** The work ended as blocked: handed back as blocked, or as done after the agent moved the ticket to blocked. */
function endedBlocked(w: TicketWork, rec: TicketRecord): boolean {
  if (w.status === "blocked") {
    return true;
  }

  const since = rec.statusSince ? time(rec.statusSince) : NaN;
  return w.status === "done" && time(w.from) <= since && since <= time(w.to);
}

/**
 * The work that blocked a blocked ticket: of each agent's latest work on it, the latest that ended blocked. An unblock
 * round or another agent's round does not change it; the agent working on the ticket again clears it. A canceled item
 * is no work: closing an older blocked attempt that a newer one superseded, or a round dropped before it started, ends
 * it after the work that blocked the ticket and would otherwise clear it.
 */
export function blockedWork(
  rec: TicketRecord | undefined,
  work: readonly TicketWork[],
): TicketWork | undefined {
  if (rec?.status !== "blocked") {
    return undefined;
  }

  const latest = new Map<string, TicketWork>();
  for (const w of work.filter((x) => worksOnTicket(x.kind) && x.status !== "canceled")) {
    const seen = latest.get(w.person);
    if (!seen || time(seen.to) < time(w.to)) {
      latest.set(w.person, w);
    }
  }

  return [...latest.values()]
    .filter((w) => endedBlocked(w, rec))
    .toSorted((a, b) => time(b.to) - time(a.to))[0];
}

/** The work that ended, without the rounds still under way (a round that just started on the ticket, say). */
export const finished = (work: readonly TicketWork[]): TicketWork[] =>
  work.filter((w) => w.status !== "active" && w.status !== "waiting");

/** The agent blocked on a blocked ticket: whose work blocked it (`blockedWork`). */
export const blockedAgent = (
  rec: TicketRecord | undefined,
  work: readonly TicketWork[],
): string | undefined => blockedWork(rec, work)?.person;

/** The tickets that block the ticket and are still open, as last read. */
export const openBlockers = (rec: TicketRecord | undefined): string[] =>
  (rec?.blockedBy ?? []).filter((b) => !isTerminal(b.status)).map((b) => b.key);
