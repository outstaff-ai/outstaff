import type { LinkedIssue, Logger, Tracker } from "@outstaff/core";
import type { Offer } from "#/office-client/index.js";
import type { OfficeClient } from "#/verbs/office.types.js";
import type { TicketCheck } from "#/verbs/types.js";
import { reason } from "./reason.js";

const CLOSED = new Set(["done", "canceled"]);

/** Rounds whose blocked hand-back is not about the ticket's own work: the PM's unblock round is her escalation. */
const NOT_OWN_WORK = new Set(["unblock"]);

type PrLister = Pick<OfficeClient, "prList">;

/** The ticket of a round on the agent's own ticket work, else undefined. */
function ownTicket({ workItem }: Offer): string | undefined {
  const { subject, kind } = workItem;
  return subject?.type === "ticket" && !NOT_OWN_WORK.has(kind) ? subject.ref : undefined;
}

/** `ACME-1's acme/shop#12 (https://…)`: a blocker's pull request open for review. */
const named = (key: string, pr: { ref: string; url?: string | undefined }) =>
  `${key}'s ${pr.ref}${pr.url ? ` (${pr.url})` : ""}`;

/** What `ost handback blocked` answers, once, when every open blocker has a pull request open for review. */
export const stackRefusal = (key: string, prs: string[]): string =>
  `Not handed back yet: what blocks ${key} is code in a pull request open for review: ${prs.join("; ")}. A dependency on code is a stack, not a block: start ${key} from the branch it builds on, open its pull request against that branch and say in the description which merges first (references/git.md, "Stacked pull requests"). If ${key} needs more than that code (its deploy, a decision, an answer), say what on ${key} and hand back blocked again. You are asked this once per round.`;

/** The pull requests open for review of each open blocker, or undefined when one has none. */
async function inReview(office: PrLister, blockers: LinkedIssue[]): Promise<string[] | undefined> {
  const found: string[] = [];
  for (const b of blockers) {
    const { prs } = await office.prList({ state: "open", ticket: b.key, limit: 20 });
    const ready = prs.filter((p) => !p.draft);
    if (ready.length === 0) {
      return undefined;
    }

    found.push(...ready.map((p) => named(b.key, p)));
  }

  return found;
}

/**
 * The round's check that a block on code is a stack (decision 0044): a `blocked` hand-back of the agent's own ticket
 * work is refused once when the ticket has no open pull request of its own yet, and has open blockers that each have a
 * pull request open for review, not a draft. A
 * ticket or pull request list the agent cannot read never stops the hand-back.
 */
export function createStackCheck(
  offer: Offer,
  tracker: Tracker | undefined,
  office: PrLister | undefined,
  log?: Logger,
): TicketCheck {
  const key = ownTicket(offer);
  let refused = false;

  // A ticket with a pull request of its own stacked already: its block is something else.
  const waitsOnReview = async (ticket: string) => {
    const own = await office!.prList({ state: "open", ticket, limit: 1 });
    if (own.prs.length > 0) {
      return undefined;
    }

    const issue = await tracker!.getIssue(ticket);
    const open = (issue.blockedBy ?? []).filter((b) => !CLOSED.has(b.status.canonical ?? ""));
    return open.length > 0 ? inReview(office!, open) : undefined;
  };

  return {
    async check(status) {
      if (refused || status !== "blocked" || !key || !tracker || !office) {
        return undefined;
      }

      const prs = await waitsOnReview(key).catch((err: unknown) => {
        log?.warn("could not read what the blocked ticket waits on", { key, error: reason(err) });
        return undefined;
      });

      if (!prs) {
        return undefined;
      }

      refused = true;
      log?.info("a blocked hand-back was refused once: its blockers' code is open for review", {
        workItemId: offer.workItem.id,
        key,
      });

      return stackRefusal(key, prs);
    },
  };
}

/** The checks in turn: the first refusal, else none. */
export const allChecks = (...checks: TicketCheck[]): TicketCheck => ({
  async check(status) {
    for (const c of checks) {
      const refusal = await c.check(status);
      if (refusal) {
        return refusal;
      }
    }

    return undefined;
  },
});
