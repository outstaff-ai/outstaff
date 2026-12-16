import type { Logger } from "@outstaff/core";
import { REACTS_TO_CLOSE } from "#/scheduler/index.js";
import type { Store, WorkItem } from "#/store/index.js";
import { isTerminal } from "./derive.js";
import type { PrRecord, TicketRecord } from "./types.js";

type Reader = Pick<Store, "getSubject">;

/**
 * The records are read from the store, not the work state's memory: it forgets a closed ticket or pull request after
 * its retention, and a blocked item on it may be older than that.
 */
const prRecord = async (store: Reader, ref: string) =>
  (await store.getSubject("pr", ref))?.data as PrRecord | undefined;

const ticketRecord = async (store: Reader, key: string) =>
  (await store.getSubject("ticket", key))?.data as TicketRecord | undefined;

const closedAs = (status: string | undefined) =>
  status === "canceled" ? "canceled" : "closed as done";

async function ticketClosed(store: Reader, key: string): Promise<string | undefined> {
  const rec = await ticketRecord(store, key);
  return isTerminal(rec?.status) ? `${key} was ${closedAs(rec?.status)}` : undefined;
}

const ticketStatus = async (store: Reader, key: string | undefined) =>
  key ? (await ticketRecord(store, key))?.status : undefined;

/** How a pull request closed, by its state: nothing while it is open, or when the office has no record of it. */
const PR_CLOSED: Record<string, string> = { merged: "merged", closed: "closed without merging" };

/** Why work on a merged or closed pull request is moot, by the status of its ticket. */
function afterClose(
  item: WorkItem,
  what: string,
  ticket: string | undefined,
  status: string | undefined,
): string | undefined {
  if (isTerminal(status)) {
    return `${what} and ${ticket} was ${closedAs(status)}`;
  }

  return REACTS_TO_CLOSE.has(item.kind) || status === "blocked" ? undefined : what;
}

/**
 * Why blocked work on a pull request is moot: it is merged or closed. Work that reacts to the merge (its failed merge
 * checks, feedback on it) is about the ticket, and so is a block its ticket still shows: either stays until the ticket
 * closes. Work on a pull request still open goes on when its ticket is done (a stack can close the ticket early), and
 * ends when its ticket is canceled: nobody wants it any more.
 */
async function prClosed(store: Reader, item: WorkItem, ref: string): Promise<string | undefined> {
  const pr = await prRecord(store, ref);
  const status = await ticketStatus(store, pr?.ticket);
  const how = pr ? PR_CLOSED[pr.state] : undefined;
  if (!how) {
    return status === "canceled" ? `${pr?.ticket} was canceled` : undefined;
  }

  return afterClose(item, `pull request ${ref} was ${how}`, pr?.ticket, status);
}

/**
 * Why a blocked item is moot, or undefined: its ticket is done or canceled, or its pull request merged or closed. An
 * item about a document or a conversation, or about a subject the office has no record of, never is.
 */
export function whyMoot(store: Reader, item: WorkItem): Promise<string | undefined> {
  const s = item.subject;
  if (s?.type === "ticket") {
    return ticketClosed(store, s.ref);
  }

  return s?.type === "pr" ? prClosed(store, item, s.ref) : Promise.resolve(undefined);
}

/**
 * Closes (cancels) the blocked items whose subject closed, of anyone, with a journal line saying why and, when given,
 * how it was found; with `status: "waiting"`, the waiting ones instead, which no event closes once their pull request
 * merged. `about` narrows the items looked at, for example to those of one event's ticket. Bookkeeping: it decides
 * nothing and wakes no one. Returns the ids it closed.
 */
export async function closeMootBlocked(
  deps: {
    store: Pick<Store, "listItems" | "getSubject" | "updateItem" | "appendJournal">;
    logger: Pick<Logger, "info">;
  },
  opts: {
    about?: (item: WorkItem) => Promise<boolean>;
    found?: string;
    status?: "blocked" | "waiting";
  } = {},
): Promise<string[]> {
  const { store, logger } = deps;
  const status = opts.status ?? "blocked";
  const closed: string[] = [];
  for (const item of await store.listItems({ status })) {
    const why = (!opts.about || (await opts.about(item))) && (await whyMoot(store, item));
    if (!why) {
      continue;
    }

    await store.updateItem(item.id, { status: "canceled" });
    const found = opts.found ? ` ${opts.found}` : "";
    await store.appendJournal(
      item.id,
      "office",
      `Closed: ${why}, so this ${status} work is moot.${found}`,
    );

    logger.info(`closed ${status} work item ${item.id} for ${item.person}: ${why}`);
    closed.push(item.id);
  }

  return closed;
}
