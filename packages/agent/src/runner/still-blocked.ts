import type { Issue, Logger, Member, Tracker } from "@outstaff/core";
import type { Offer } from "#/office-client/index.js";
import type { DeclaredHandBack, TicketCheck } from "#/verbs/types.js";
import { reason } from "./reason.js";

/**
 * The rounds that resume a ticket the agent handed back as blocked: a comment on it (`ticket_comment`, on a ticket
 * still blocked when the round was offered), or its blockers closing or an unblock from the dashboard (`unblocked`).
 */
const RESUMING = new Set(["ticket_comment", "unblocked"]);

/** Where a human holds a ticket on purpose: in review with them, or closed. */
const HELD_ON_PURPOSE = new Set(["review", "done", "canceled"]);

/** The hand-backs that leave the ticket to go on, which a ticket still blocked or with a human contradicts. */
const CHECKED = new Set<DeclaredHandBack>(["done", "silent"]);

/**
 * The ticket of a round that resumes it after a block, else undefined. Not a chat request, nor a round on a pull
 * request (one in review waits on the human), nor a comment on a blocked ticket the agent holds (the PM holds one to
 * unblock it), nor any other kind: a review hand-off, a PM's unblock round, a mention or a question leave the ticket
 * with whom they found it.
 */
export function resumedTicket({ workItem }: Offer): string | undefined {
  const { kind, subject, ticketStatus, origin, assignedToYou } = workItem;
  if (origin || subject?.type !== "ticket" || !RESUMING.has(kind)) {
    return undefined;
  }

  // A comment on a blocked ticket the agent holds is one it holds to unblock for a teammate (the PM), not its own.
  const resumes = kind === "unblocked" || (ticketStatus === "blocked" && !assignedToYou);
  return resumes ? subject.ref : undefined;
}

const named = (m: Member) => `${m.name}${m.username ? ` (@${m.username})` : ""}`;

/** The human who holds the ticket outside review, else undefined. */
const heldByHuman = ({ assignee, status }: Issue) =>
  assignee?.kind === "human" && !HELD_ON_PURPOSE.has(status.canonical ?? "") ? assignee : undefined;

/** What is still wrong with the ticket, in words, or undefined when it is not blocked and no human holds it. */
function stillHeld(issue: Issue): string | undefined {
  const human = heldByHuman(issue);
  if (issue.status.canonical === "blocked") {
    return human ? `is still blocked and assigned to ${named(human)}, a human` : "is still blocked";
  }

  return human
    ? `is still assigned to ${named(human)}, a human, in ${issue.status.name}`
    : undefined;
}

/** What `ost handback` answers, once, when the ticket the round resumes is still blocked or with a human. */
export const stillBlockedRefusal = (key: string, what: string): string =>
  `Not handed back yet: ${key} ${what}. If the work goes on, assign it to yourself (or to whoever owns the work now) and move it to active (\`ost ticket assign ${key} me\`, \`ost ticket move ${key} active\`); when it goes on in sub-tickets, ${key} is their active parent, and yours. Then hand back again. If something is still missing, say what on the ticket and hand back blocked. You are asked this once per round.`;

/**
 * The round's check that the ticket it resumes is not left blocked on a human. In a round that resumes a ticket the
 * agent handed back as blocked (`resumedTicket`), a `done` or `silent` hand-back is refused once while that ticket is
 * still blocked, or with a human outside review. A ticket the agent itself moved to blocked in the round is handed
 * back as blocked anyway, and a ticket the tracker cannot read never stops the hand-back.
 */
export function createTicketCheck(
  offer: Offer,
  tracker: Tracker | undefined,
  moved: ReadonlyMap<string, string>,
  log?: Logger,
): TicketCheck {
  const key = resumedTicket(offer);
  let refused = false;
  // Not once it refused, nor for a blocked hand-back, nor for a ticket the agent itself blocked in the round.
  const applies = (status: DeclaredHandBack) =>
    !refused && CHECKED.has(status) && key !== undefined && moved.get(key) !== "blocked";

  return {
    async check(status) {
      if (!key || !tracker || !applies(status)) {
        return undefined;
      }

      const issue = await tracker.getIssue(key).catch((err: unknown) => {
        log?.warn("could not read the ticket a hand-back leaves", { key, error: reason(err) });
        return undefined;
      });

      const what = issue && stillHeld(issue);
      if (!what) {
        return undefined;
      }

      refused = true;
      log?.info("a hand-back was refused once: its ticket is still blocked or with a human", {
        workItemId: offer.workItem.id,
        key,
      });

      return stillBlockedRefusal(key, what);
    },
  };
}
