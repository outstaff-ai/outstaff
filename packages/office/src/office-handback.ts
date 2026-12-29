import { blockedNotify, type Logger, type TeamConfig, type WorkflowEvent } from "@outstaff/core";
import type { ChatRequests } from "./chat/desk.types.js";
import type { BlockNotice } from "./scheduler/index.js";
import type { NoticeSeen } from "@outstaff/policy";
import { readOrigin, threadsOf } from "./chat/origin.js";
import { itemEventSubject } from "./office-item-subject.js";
import { PR_OPEN_SOURCE } from "./office-work-made.js";
import { readNotified } from "./pipeline/notify/seen.js";
import { ROUND_START } from "./round-start.js";
import type { HandBackResult } from "./work-source.types.js";
import type { Store, WorkItem } from "./store/types.js";
import type { WorkState } from "./workstate/index.js";

const handedBackText = (item: WorkItem) => `handed back ${item.id}`;

const HANDED_BACK = new Set(["done", "waiting", "blocked"]);

/**
 * The item's tickets besides the one it is about: those its agent created (`created`), and those of the pull requests
 * it opened (`opened`). A hand-back gives the ones that are in review to the requester too. `attached` are the ones a
 * request added to the round (a further ticket its chat session filed), which the round may have moved as well.
 */
async function madeTickets(
  store: Store,
  workState: WorkState,
  item: WorkItem,
  own: string | undefined,
) {
  const refs = await store.listItemRefs(item.id);
  const prs = new Set(
    refs.filter((r) => r.type === "pr" && r.role === "created").map((r) => r.ref),
  );

  const tickets = refs.filter((r) => r.type === "ticket" && r.ref !== own);
  const opened = (key: string) =>
    workState.prsOfTicket(key).some((p) => prs.has(workState.prSubject(p.ref)));

  const keys = (keep: (r: (typeof tickets)[number]) => boolean) => [
    ...new Set(tickets.filter(keep).map((r) => r.ref)),
  ];

  return {
    created: keys((r) => r.role === "created"),
    opened: keys((r) => r.source === PR_OPEN_SOURCE || opened(r.ref)),
    attached: keys((r) => r.role === "attached"),
  };
}

// Answering comments on a document, or a question on a ticket someone else has, changes nothing on the ticket.
// Trying to unblock a ticket is not a hand-back on it either, nor the PM's round on an initiative its closing finished,
// or on the backlog when the team has capacity:
// the ticket stays as it is.
export const NOT_ON_TICKET = new Set([
  "doc_feedback",
  "asked",
  "unblock",
  "initiative_done",
  "reconcile",
  "capacity",
]);

/** The hand-back's status: the item's, except a silent finish, which leaves the item done and the ticket alone. */
const statusOf = (item: WorkItem, result: Pick<HandBackResult, "status">) =>
  result.status === "silent" ? "silent" : item.status;

/**
 * The ticket as the round found it: a silent finish puts it back (`hand_back_silent_restores`), and a round that found
 * it in review with the human it hands back to gave them nothing new (`notify_human_on_handoff`).
 */
async function beforeOf(
  store: Pick<Store, "getSubject">,
  item: WorkItem,
  ticket: string | undefined,
) {
  if (!ticket) {
    return undefined;
  }

  const start = (await store.getSubject(ROUND_START, item.id))?.data as
    | {
        ticket: string;
        status?: string;
        assignee?: { id: string; kind: string };
        escalated?: boolean;
        fromChat?: boolean;
      }
    | undefined;

  return start?.ticket === ticket
    ? {
        status: start.status,
        ...(start.assignee ? { assignee: start.assignee } : {}),
        ...(start.escalated ? { escalated: true } : {}),
        ...(start.fromChat ? { fromChat: true } : {}),
      }
    : undefined;
}

/**
 * The hand-back event's data: the item, its status, summary and message, the ticket before the round, and the step the
 * agent takes once its pull request merges.
 */
async function dataOf(
  store: Pick<Store, "getSubject">,
  item: WorkItem,
  result: HandedBackResult,
  ticket: string | undefined,
) {
  const before = await beforeOf(store, item, ticket);
  return {
    workItem: item.id,
    kind: item.kind,
    status: statusOf(item, result),
    summary: result.summary,
    ...(result.message ? { message: result.message } : {}),
    ...(before ? { before } : {}),
    ...(result.waitingOn?.length ? { waitingOn: result.waitingOn } : {}),
    ...(result.silentAgain ? { silentAgain: result.silentAgain } : {}),
    ...(result.lesson ? { lesson: result.lesson } : {}),
    ...(result.afterMerge ? { afterMerge: result.afterMerge } : {}),
  };
}

/**
 * Re-reads who last worked on what, the tickets, and their open pull requests (the heads the round pushed, which a
 * notice remembers), as the agent's hand-back is what they are read for.
 */
const refresh = (workState: WorkState, person: string, tickets: string[]) =>
  Promise.all([
    workState.refreshWorkers(),
    ...tickets.map((key) => workState.refreshTicket(key, { kind: "agent", id: person })),
    ...tickets.map((key) => workState.refreshPrsOf(key)),
  ]);

/**
 * What the human the hand-back goes to hears of the ticket elsewhere: `chat`, the chat members whose threads the item
 * came from or was attached from, where the chat desk posts its result; `notified`, what the last notice about the
 * ticket put in front of its human.
 */
async function toldOf(
  store: Store,
  item: WorkItem,
  ticket: string | undefined,
): Promise<{ chat?: string[]; notified?: NoticeSeen }> {
  const origin = await readOrigin(store, item.id);
  const chat = origin && !origin.filed ? threadsOf(origin).map((t) => t.requester.id) : [];
  const notified = ticket ? await readNotified(store, ticket) : undefined;
  return { ...(chat.length > 0 ? { chat } : {}), ...(notified ? { notified } : {}) };
}

type HandedBackDeps = {
  store: Store;
  workState: WorkState;

  /** Has the event judged by the pipeline. */
  judge: (event: WorkflowEvent, meta: { source: string; externalId: string }) => Promise<unknown>;
  log: Logger;

  /** The team: whether the blocked agent told the requester itself (`policies.hand_back.blocked_notify`). */
  team?: Pick<TeamConfig, "people" | "policies"> | undefined;
};

/** What of the hand-back its event and the escalation read. */
type HandedBackResult = Omit<HandBackResult, "links" | "toReview" | "usage">;

/** The escalation's event: the PM's message, and `told` when the blocked agent told the requester itself. */
function escalatedEvent(item: WorkItem, ticket: string, result: HandedBackResult, told: boolean) {
  const event: WorkflowEvent = {
    type: "agent.escalated",
    subject: { ticket },
    actor: { kind: "agent", id: item.person },
    data: {
      workItem: item.id,
      kind: item.kind,
      summary: result.summary,
      ...(result.message ? { message: result.message } : {}),
      ...(told ? { told } : {}),
    },
  };

  return event;
}

/**
 * The PM's escalation: her `unblock` round handed back as blocked (`escalation`), so only a human can unblock the
 * ticket. `agent.escalated` has the office give it to the requester and tell them the blocked agent's question once,
 * with her message as a line of her own.
 */
async function escalate(
  deps: HandedBackDeps,
  item: WorkItem,
  result: HandedBackResult,
  handedBack: (item: WorkItem, result: HandedBackResult) => Promise<void>,
) {
  // The round may be on the blocked pull request (a deploy that failed after its merge): escalate its ticket.
  const ticket = item.subject
    ? (await itemEventSubject(deps.store, item.subject))?.ticket
    : undefined;

  if (!ticket) {
    deps.log.warn(`${item.person}'s escalation has no ticket: handed back as blocked instead`, {
      item: item.id,
    });

    return handedBack(item, result);
  }

  await deps.workState.refreshTicket(ticket, { kind: "agent", id: item.person }).catch(() => {});
  const told = deps.team !== undefined && blockedNotify(deps.team) === "agent";
  const run = (await deps.store.listRuns(item.id)).at(-1)?.id ?? "0";
  await deps.judge(escalatedEvent(item, ticket, result, told), {
    source: "workstate",
    externalId: `escalated:${item.id}:${run}`,
  });

  deps.log.info(`${item.person} escalated ${ticket} to a human`, { item: item.id });
}

/**
 * What follows an agent's hand-back of an item: an `agent.handed_back` event for its ticket or pull request, with the
 * summary the agent handed back; for the PM's escalation of an `unblock` round, `agent.escalated`.
 */
export function createHandedBack(deps: HandedBackDeps) {
  const handedBack = createHandBackEvent(deps);
  return (item: WorkItem, result: HandedBackResult): Promise<void> =>
    result.escalated && item.kind === "unblock"
      ? escalate(deps, item, result, handedBack)
      : handedBack(item, result);
}

/** The `agent.handed_back` event of an item's hand-back on its ticket or pull request, judged. */
function createHandBackEvent(deps: HandedBackDeps) {
  const { store, workState, judge, log } = deps;
  return async (item: WorkItem, result: HandedBackResult): Promise<void> => {
    if (!HANDED_BACK.has(item.status) || !item.subject || NOT_ON_TICKET.has(item.kind)) {
      return;
    }

    const subject = await itemEventSubject(store, item.subject);
    if (!subject) {
      return;
    }

    const runs = await store.listRuns(item.id);
    const { attached, ...made } = await madeTickets(store, workState, item, subject.ticket);
    const event: WorkflowEvent = {
      type: "agent.handed_back",
      subject,
      actor: { kind: "agent", id: item.person },
      data: {
        ...(await dataOf(store, item, result, subject.ticket)),
        ...(await toldOf(store, item, subject.ticket)),
        ...made,
      },
    };

    // The policies read who last worked on the tickets, and the tickets themselves, from the state. The agent may have
    // moved or assigned them during the round, after the tracker was last polled, so all are re-read first. So is a
    // ticket attached to the round: one it moved out of ready must not look ready to the idle pull that follows.
    const tickets = [
      ...new Set([
        ...(subject.ticket ? [subject.ticket] : []),
        ...made.created,
        ...made.opened,
        ...attached,
      ]),
    ];

    await refresh(workState, item.person, tickets).catch((error: unknown) => {
      log.warn("refreshing the state before a hand-back failed", { error: String(error) });
    });

    await judge(event, {
      source: "workstate",
      externalId: `handed_back:${item.id}:${runs.at(-1)?.id ?? "0"}`,
    });

    log.info(handedBackText(item), { person: item.person });
  };
}

/** An item the scheduler blocked: the report the blocked agent owes the requester, queued so the agent posts it as itself. */
export const reportBlocked =
  (desk: () => Pick<ChatRequests, "blocked">, log: Logger) =>
  async (b: Pick<BlockNotice, "item" | "reason" | "lost">) => {
    try {
      await desk().blocked(b.item, b.reason, b.lost);
    } catch (error) {
      log.warn("could not report a blocked item", { item: b.item.id, error: String(error) });
    }
  };
