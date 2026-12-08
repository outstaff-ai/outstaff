import type { WorkSummary } from "@outstaff/protocol";
import type { Store, WorkItem } from "./store/types.js";
import type { PrRecord, TicketRecord } from "./workstate/index.js";

/** The record of the pull request the item is about, if it is about one. */
async function prOf(store: Store, item: WorkItem): Promise<PrRecord | undefined> {
  if (item.subject?.type !== "pr") {
    return undefined;
  }

  return (await store.getSubject("pr", item.subject.ref))?.data as PrRecord | undefined;
}

/** The item's ticket: its subject, or the ticket of its pull request. */
const ticketKeyOf = (item: WorkItem, pr: PrRecord | undefined) =>
  item.subject?.type === "ticket" ? item.subject.ref : pr?.ticket;

async function ticketTitleOf(store: Store, key: string | undefined) {
  if (!key) {
    return undefined;
  }

  return ((await store.getSubject("ticket", key))?.data as TicketRecord | undefined)?.title;
}

function prFields(item: WorkItem, pr: PrRecord | undefined) {
  return {
    ...(item.subject?.type === "pr" ? { pr: item.subject.ref } : {}),
    ...(pr ? { prNumber: pr.ref.number, prTitle: pr.title } : {}),
    ...(pr?.url ? { prUrl: pr.url } : {}),
  };
}

const BLOCKED = "Blocked: ";

/** Cut to one paragraph of a few lines, for a list. */
const short = (text: string) => (text.length > 400 ? `${text.slice(0, 399)}…` : text);

/**
 * Why the item waits, from its journal: the reason it was blocked (its runs were lost, the agent's own words, the
 * loop guard), or for a queued item held back, the scheduler's last word on it (a lost or failed run), else until when.
 */
async function whyOf(store: Pick<Store, "readJournal">, item: WorkItem) {
  if (item.status === "blocked") {
    const line = (await store.readJournal(item.id)).findLast((j) => j.text.startsWith(BLOCKED));
    return line ? short(line.text.slice(BLOCKED.length)) : undefined;
  }

  if (item.status !== "queued" || item.notBefore === null) {
    return undefined;
  }

  const last = (await store.readJournal(item.id)).at(-1);
  return last?.author === "scheduler" ? short(last.text) : `held back until ${item.notBefore}`;
}

/** An item as the protocol lists it. */
export async function summarizeItem(
  store: Store,
  item: WorkItem,
  current?: string,
): Promise<WorkSummary> {
  const pr = await prOf(store, item);
  const ticketKey = ticketKeyOf(item, pr);
  const ticketTitle = await ticketTitleOf(store, ticketKey);
  const why = await whyOf(store, item);
  return {
    id: item.id,
    title: item.title,
    status: item.status,
    kind: item.kind,
    ...(ticketKey ? { ticketKey } : {}),
    ...(ticketTitle ? { ticketTitle } : {}),
    ...prFields(item, pr),
    ...(current === item.id ? { current: true } : {}),
    ...(why ? { why } : {}),
  };
}
