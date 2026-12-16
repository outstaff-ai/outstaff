import { identitiesOf } from "@outstaff/core";
import type { WorkstateCore } from "./core.types.js";
import { openBlockers } from "./blocked.js";
import { isOpen } from "./open.js";
import type { StackBase } from "./stack.types.js";
import type { PrRecord, TicketRecord } from "./types.js";

/** The pull request just became open for review: first seen so, marked ready, or newly linked to its ticket. */
export const openedForReview = (rec: PrRecord, prev: PrRecord | undefined): boolean =>
  isOpen(rec) &&
  !rec.draft &&
  rec.ticket !== undefined &&
  (!prev || !isOpen(prev) || prev.draft || prev.ticket !== rec.ticket);

/**
 * A part of one agent's split: the ticket and its blocker are sub-tickets of one parent, held by the agent the ticket
 * is assigned to. That agent orders its parts itself and stacks a part on another's code with no link, so a link
 * between them is for an outcome a branch cannot hold (a deploy, a decision): its pull request starts nothing.
 */
export function splitOfOneAgent(
  core: WorkstateCore,
  rec: TicketRecord,
  blocker: TicketRecord,
): boolean {
  if (!rec.parent || rec.parent !== blocker.parent) {
    return false;
  }

  const holder = core.tickets.get(rec.parent)?.assignee;
  return holder?.kind === "agent" && holder.id === rec.assignee?.id;
}

/** The team's own: a pull request by one of its agents or trusted humans. A stranger's starts nothing. */
function byTeam(core: WorkstateCore, pr: PrRecord): boolean {
  const login = pr.author.login.toLowerCase();
  return (
    pr.author.person !== undefined ||
    identitiesOf(core.team, "vcs").humans.some((h) => h.value.toLowerCase() === login)
  );
}

/** The team's pull requests of a ticket that are open for review, not drafts. */
const inReview = (core: WorkstateCore, key: string): PrRecord[] =>
  [...core.prs.values()].filter(
    (p) => p.ticket === key && isOpen(p) && !p.draft && byTeam(core, p),
  );

const baseOf = (core: WorkstateCore, key: string, pr: PrRecord): StackBase => ({
  ticket: key,
  pr: core.prSubject(pr.ref),
  number: pr.ref.number,
  title: pr.title,
  branch: pr.headRef,
  url: pr.url,
});

/**
 * What a blocked ticket can stack on: a pull request open for review of each of its open blockers. Undefined for a
 * ticket that is not blocked, or when a blocker still open has none (its code is in no pull request yet, or only in a
 * draft): the ticket stays as it is.
 */
export function stackOf(
  core: WorkstateCore,
  rec: TicketRecord | undefined,
): StackBase[] | undefined {
  if (rec?.status !== "blocked" || rec.goneAt) {
    return undefined;
  }

  const bases: StackBase[] = [];
  for (const key of openBlockers(rec)) {
    const prs = inReview(core, key);
    if (prs.length === 0) {
      return undefined;
    }

    bases.push(...prs.map((pr) => baseOf(core, key, pr)));
  }

  return bases.length > 0 ? bases : undefined;
}
