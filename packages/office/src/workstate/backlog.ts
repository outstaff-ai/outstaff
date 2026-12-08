import { initiativeApproval, type ApprovalState } from "@outstaff/core";
import type { WorkstateCore } from "./core.types.js";
import type { BacklogView, CandidateInitiative, StartableTicket } from "./backlog.types.js";
import { isTerminal } from "./derive.js";
import type { TicketRecord } from "./types.js";

/** Approval as the work state's records have it: each ticket's milestone and parent as the tracker last said. */
export const approvalOf = (core: Pick<WorkstateCore, "tickets">): ApprovalState => ({
  initiativeOf: (key) => core.tickets.get(key)?.initiative,
  parentOf: (key) => core.tickets.get(key)?.parent,
  ticketStatus: (key) => core.tickets.get(key)?.status,
});

/** A backlog ticket none of whose linked blockers is open. */
const free = (t: TicketRecord) =>
  !t.goneAt && t.status === "backlog" && (t.blockedBy ?? []).every((b) => isTerminal(b.status));

/** Most urgent first, then the oldest in its status. */
const byPriority = (a: TicketRecord, b: TicketRecord) =>
  (a.priority ?? Infinity) - (b.priority ?? Infinity) ||
  (a.statusSince ?? a.updatedAt).localeCompare(b.statusSince ?? b.updatedAt);

/**
 * The initiative a ticket that is not approved belongs to, as a candidate: its milestone when planned, else its parent
 * when that waits in the backlog too, else the ticket alone. A milestone or parent that is finished holds none.
 */
export function initiativeKey(
  core: Pick<WorkstateCore, "tickets">,
  t: TicketRecord,
): Pick<CandidateInitiative, "key" | "label"> | undefined {
  if (t.initiative) {
    const m = t.initiative;
    return m.status === "planned"
      ? { key: `milestone:${m.id}`, label: `milestone ${m.title} (${m.id})` }
      : undefined;
  }

  if (t.parent) {
    return core.tickets.get(t.parent)?.status === "backlog"
      ? { key: `ticket:${t.parent}`, label: `parent ${t.parent}` }
      : undefined;
  }

  return { key: `ticket:${t.key}`, label: `ticket ${t.key}` };
}

const initiativeWords = (t: TicketRecord) =>
  t.initiative ? `milestone ${t.initiative.title} (${t.initiative.id})` : `parent ${t.parent}`;

/**
 * The backlog tickets nothing blocks, from the records: those of approved initiatives may start, and the others group
 * into the initiatives a trusted human could start next. Each in the order the tickets would be pulled.
 */
export function backlogView(core: Pick<WorkstateCore, "tickets">): BacklogView {
  const approval = approvalOf(core);
  const startable: StartableTicket[] = [];
  const candidates = new Map<string, CandidateInitiative>();
  for (const t of [...core.tickets.values()].filter(free).toSorted(byPriority)) {
    if (initiativeApproval(approval, t.key).ok) {
      startable.push({
        ticket: t.key,
        title: t.title,
        ...(t.assignee ? { assignee: t.assignee.id } : {}),
        initiative: initiativeWords(t),
      });

      continue;
    }

    const of = initiativeKey(core, t);
    if (of) {
      const c = candidates.get(of.key) ?? { ...of, tickets: [] };
      candidates.set(of.key, { ...c, tickets: [...c.tickets, t.key] });
    }
  }

  return { startable, candidates: [...candidates.values()] };
}
