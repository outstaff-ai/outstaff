import { prLabel } from "./log.js";
import type { FinishedInitiative, InitiativesOptions } from "./office-initiatives.types.js";
import type { WorkItem } from "./store/types.js";
import { totalsOf } from "./usage/totals.js";
import type { TicketRecord } from "./workstate/index.js";

/** The most of each list the PM's instruction carries. */
const LISTED = 40;

const HOUR = 60 * 60 * 1000;

type Deps = Pick<InitiativesOptions, "store" | "workState">;

/** The ticket's merged pull requests, as the summary links them. */
const mergedPrs = (deps: Deps, key: string) =>
  deps.workState
    .prsOfTicket(key)
    .filter((p) => p.state === "merged")
    .map((p) => ({ ref: prLabel(p.ref), ...(p.url ? { url: p.url } : {}) }));

/** The initiative's tickets done, each with its merged pull requests, and those canceled. */
function ticketsOf(deps: Deps, f: FinishedInitiative) {
  const recs = f.tickets
    .map((k) => deps.workState.ticket(k))
    .filter((r): r is TicketRecord => r !== undefined);

  const done = recs.filter((r) => r.status === "done").slice(0, LISTED);
  return {
    done: done.map((r) => ({ ticket: r.key, title: r.title, prs: mergedPrs(deps, r.key) })),
    canceled: recs
      .filter((r) => r.status === "canceled")
      .slice(0, LISTED)
      .map((r) => ({ ticket: r.key, title: r.title })),
    blocks: recs.flatMap((r) => (r.blocks ?? []).map((ticket) => ({ ticket, from: r.key }))),
  };
}

/** The work items on the initiative's tickets: their subject or references name one of them. */
async function itemsOf(deps: Deps, tickets: readonly string[]): Promise<WorkItem[]> {
  const ids = new Set<string>();
  for (const t of tickets) {
    for (const id of await deps.store.itemsOfTicket(t)) {
      ids.add(id);
    }
  }

  return ids.size === 0 ? [] : (await deps.store.listItems()).filter((i) => ids.has(i.id));
}

/**
 * The follow-ups left in the backlog: tickets outside the initiative that its work items filed, or that its tickets
 * block, still in the backlog. Each once, with the ticket it came from.
 */
async function followupsOf(
  deps: Deps,
  f: FinishedInitiative,
  items: readonly WorkItem[],
  blocks: { ticket: string; from: string }[],
) {
  const filed: { ticket: string; from: string }[] = [];
  for (const item of items) {
    const refs = await deps.store.listItemRefs(item.id);
    const from = item.subject?.type === "ticket" ? item.subject.ref : "";
    filed.push(
      ...refs
        .filter((r) => r.type === "ticket" && r.role === "created")
        .map((r) => ({ ticket: r.ref, from })),
    );
  }

  const inIt = new Set(f.tickets);
  const seen = new Set<string>();
  return [...filed, ...blocks]
    .filter((c) => !inIt.has(c.ticket) && deps.workState.ticketStatus(c.ticket) === "backlog")
    .filter((c) => !seen.has(c.ticket) && seen.add(c.ticket))
    .slice(0, LISTED)
    .map((c) => ({
      ticket: c.ticket,
      title: deps.workState.ticket(c.ticket)?.title ?? "",
      ...(c.from ? { from: c.from } : {}),
    }));
}

/** Who worked on it, when it started, and its cost and agent time, from the office's work items and runs. */
async function workOf(deps: Deps, items: readonly WorkItem[], to: string) {
  if (items.length === 0) {
    return { people: [] };
  }

  const ids = new Set(items.map((i) => i.id));
  const from = items.map((i) => i.createdAt).reduce((a, b) => (a < b ? a : b));
  const people = [...new Set(items.map((i) => i.person))];

  const rows = await deps.store.listRunUsage({ workItemIds: [...ids] });
  const runs = (await deps.store.listPeriodRuns(from, to)).filter((r) => ids.has(r.workItemId));
  const ms = runs.reduce((n, r) => n + Date.parse(r.finishedAt ?? to) - Date.parse(r.startedAt), 0);

  const totals = totalsOf(rows);
  const usage = { costUsd: totals.costUsd, runs: totals.runs, hours: ms / HOUR };
  return { people, from, ...(totals.runs > 0 ? { usage } : {}) };
}

/** Whom the summary is for: the parent's requester, else the humans the PM's proposal of it went to; none if unknown. */
async function approversOf(deps: Deps, f: FinishedInitiative): Promise<string[]> {
  const requester = f.kind === "parent" ? deps.workState.requester(f.id) : undefined;
  if (requester) {
    return [requester];
  }

  const key = f.kind === "milestone" ? `milestone:${f.id}` : `ticket:${f.id}`;
  const proposal = (await deps.workState.proposals()).findLast(
    (p) => p.key === key && (p.to?.length ?? 0) > 0,
  );

  return proposal?.to ?? [];
}

/** In words: `milestone Checkout (7)` or `parent ticket ACME-20 (Checkout)`. */
const labelOf = (f: FinishedInitiative) =>
  f.kind === "milestone" ? `milestone ${f.title} (${f.id})` : `parent ticket ${f.id} (${f.title})`;

/**
 * The facts of a finished initiative an `initiative.finished` carries (decision 0040): its tickets done with their
 * merged pull requests, those canceled, the follow-ups left in the backlog, who worked on it, from when to `to`, its
 * cost and agent time, and the humans who approved it, as far as the office knows.
 */
export async function initiativeFacts(deps: Deps, f: FinishedInitiative, to: string) {
  const { blocks, ...tickets } = ticketsOf(deps, f);
  const items = await itemsOf(deps, f.tickets);
  return {
    kind: f.kind,
    id: f.id,
    title: f.title,
    label: labelOf(f),
    ...tickets,
    followups: await followupsOf(deps, f, items, blocks),
    ...(await workOf(deps, items, to)),
    to,
    tell: await approversOf(deps, f),
  };
}
