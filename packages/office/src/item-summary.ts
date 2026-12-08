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

/** Longest `why` a work list gives, in characters: enough for a block for lost runs, which is one long line. */
const MAX_WHY = 400;

/** The first line of `text` that has anything, cut to `MAX_WHY`. */
function oneLine(text: string | null | undefined): string | undefined {
  const line = text
    ?.split("\n")
    .map((l) => l.trim())
    .find(Boolean);

  return !line || line.length <= MAX_WHY ? line : `${line.slice(0, MAX_WHY - 1).trimEnd()}…`;
}

const latest = <T>(items: readonly T[], at: (t: T) => string | null): T | undefined =>
  items.reduce<T | undefined>((a, b) => (!a || (at(b) ?? "") >= (at(a) ?? "") ? b : a), undefined);

const BLOCKED = "Blocked: ";

type Waits = Pick<WorkSummary, "since" | "why">;

/** Since when (the item's last change when nothing says) and why, when there is a reason. */
function waits(
  item: WorkItem,
  since: string | null | undefined,
  text: string | null | undefined,
): Waits {
  const why = oneLine(text);
  return { since: since ?? item.updatedAt, ...(why ? { why } : {}) };
}

/** A blocked item: the reason it was blocked (its runs were lost, the agent's own words, the loop guard) and when. */
async function blockedFields(store: Store, item: WorkItem): Promise<Waits> {
  const entries = (await store.readJournal(item.id)).filter((e) => e.text.startsWith(BLOCKED));
  const entry = latest(entries, (e) => e.at);
  return waits(item, entry?.at, entry?.text.slice(BLOCKED.length));
}

/** A waiting item: what it waits for, as its last round said, and since it ended. */
async function waitingFields(store: Store, item: WorkItem): Promise<Waits> {
  const finished = (await store.listRuns(item.id)).filter((r) => r.finishedAt);
  const run = latest(finished, (r) => r.finishedAt);
  return waits(item, run?.finishedAt, run?.outcome);
}

/** A queued item held back before it is offered again: the scheduler's last word on it (a lost or failed run), else until when. */
async function heldFields(store: Store, item: WorkItem): Promise<Waits> {
  const last = (await store.readJournal(item.id)).at(-1);
  const why = last?.author === "scheduler" ? oneLine(last.text) : undefined;
  return { why: why ?? `held back until ${item.notBefore}` };
}

/** Why an item waits and since when, from the office's records; nothing for an item that does not wait. */
function waitFields(store: Store, item: WorkItem): Promise<Waits> | Waits {
  if (item.status === "blocked") {
    return blockedFields(store, item);
  }

  if (item.status === "waiting") {
    return waitingFields(store, item);
  }

  return item.status === "queued" && item.notBefore !== null ? heldFields(store, item) : {};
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
  return {
    id: item.id,
    title: item.title,
    status: item.status,
    kind: item.kind,
    ...(ticketKey ? { ticketKey } : {}),
    ...(ticketTitle ? { ticketTitle } : {}),
    ...prFields(item, pr),
    ...(current === item.id ? { current: true } : {}),
    ...(await waitFields(store, item)),
  };
}
