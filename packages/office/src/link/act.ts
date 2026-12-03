import type { WorkflowEvent } from "@outstaff/core";
import type { LinkErrorCode, LinkRequest, LinkResponse } from "@outstaff/protocol";
import { itemTicket } from "#/item-ticket.js";
import { findItem } from "./item.js";
import type { OfficeLinkOptions } from "./link.types.js";

type Params = Extract<LinkRequest, { method: "act" }>["params"];

const MAX_BY = 100;

const isPlain = (c: string) => c !== "@" && c.charCodeAt(0) > 0x1f && c.charCodeAt(0) !== 0x7f;

/** Who acted, as the comment names them: no control characters and no `@`, so it wakes nobody. */
const label = (by: string) =>
  [...by].filter(isPlain).join("").trim().slice(0, MAX_BY) || "dashboard";

const refuse = (id: string, code: LinkErrorCode, message: string): LinkResponse => ({
  id,
  error: { code, message },
});

/** The ticket status each action needs. */
const NEEDS = { unblock: "blocked", review: "review" } as const;

/** Why the item does not fit an unblock, or undefined when it does. */
function unblockMismatch(p: Params, item: { status: string }): string | undefined {
  if (item.status !== "blocked") {
    return `Work item ${p.item} is ${item.status}; only a blocked item can be unblocked.`;
  }

  return p.note ? undefined : "Say why in `note`: it is required to unblock.";
}

/** Why the action does not fit the item and its ticket, or undefined when it does. */
function mismatch(
  opts: OfficeLinkOptions,
  p: Params,
  item: { status: string },
  ticket: string,
): string | undefined {
  const problem = p.action === "unblock" ? unblockMismatch(p, item) : undefined;
  if (problem) {
    return problem;
  }

  const status = opts.workState?.ticket(ticket)?.status;
  return status === NEEDS[p.action]
    ? undefined
    : `Ticket ${ticket} is ${status ?? "unknown"}; only one that is ${NEEDS[p.action]} can be ${p.action === "unblock" ? "unblocked" : "asked for review"}.`;
}

/** The act as an event for the pipeline, which decides what follows: who comments, moves and is woken. */
function event(opts: OfficeLinkOptions, p: Params, ticket: string): WorkflowEvent {
  return {
    type: "link.acted",
    subject: { ticket },
    actor: { kind: "automation", id: "link" },
    data: {
      action: p.action,
      by: label(p.by),
      ...(p.note ? { note: p.note } : {}),
      at: opts.clock.now().toISOString(),
    },
  };
}

/**
 * `act`: the dashboard unblocks an item or asks for review of its ticket. The office writes only a tracker comment and
 * status (decision 0016), decided by the pipeline like any other event (decision 0018), and only when `link.actions` is on.
 */
export async function act(opts: OfficeLinkOptions, id: string, p: Params): Promise<LinkResponse> {
  if (!opts.actions || !opts.judge) {
    return refuse(
      id,
      "forbidden",
      "The team file does not allow actions over the link (link.actions).",
    );
  }

  const item = await opts.store.getItem(p.item);
  if (!item) {
    return refuse(id, "not_found", `No work item ${p.item}.`);
  }

  const ticket = await itemTicket(opts.store, item);
  if (!ticket) {
    return refuse(id, "invalid", `Work item ${p.item} is not about a ticket.`);
  }

  const problem = mismatch(opts, p, item, ticket);
  if (problem) {
    return refuse(id, "invalid", problem);
  }

  const at = opts.clock.now().toISOString();
  await opts.judge(event(opts, p, ticket), {
    source: "link",
    // To the minute, so a double click or a resend is one act and a later request is another.
    externalId: `${p.action}:${item.id}:${at.slice(0, 16)}`,
  });

  const found = await findItem(opts.store, item.id, opts.links);
  return { id, result: { item: found!.item } };
}
