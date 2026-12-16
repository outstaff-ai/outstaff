import { parseRepoUrl, type TeamConfig } from "@outstaff/core";
import type { WorkstateCore } from "./core.types.js";
import type { HumanWait, QuestionBook, WaitingPr } from "./human-waits.types.js";
import { isOpen } from "./open.js";
import type { PrRecord, TicketRecord } from "./types.js";

type Core = Pick<WorkstateCore, "team" | "tickets" | "prs" | "workers" | "prSubject">;

const verdict = (pr: PrRecord, state: string, human: boolean) =>
  (pr.verdicts ?? []).some((v) => v.state === state && (!human || v.kind === "human"));

/** Someone's request for changes stands: the work is back with its agent. */
const changesRequested = (pr: PrRecord) => verdict(pr, "changes_requested", false);

/** A trusted human approved it, and no request for changes stands. */
export const approved = (pr: PrRecord): boolean =>
  verdict(pr, "approved", true) && !changesRequested(pr);

const repoOf = (pr: PrRecord) => `${pr.ref.repo.owner}/${pr.ref.repo.name}`.toLowerCase();

/** Whether agents merge their own approved pull requests in the pull request's repository (`policies.merge`). */
export function agentsMerge(
  team: Pick<TeamConfig, "policies" | "repos">,
): (pr: PrRecord) => boolean {
  const merge = team.policies?.merge;
  if (!merge?.on_approval) {
    return () => false;
  }

  const names = merge.repos;
  const scope = (names ? team.repos.filter((r) => names.includes(r.name)) : team.repos)
    .map((r) => parseRepoUrl(r.url))
    .map((r) => `${r.owner}/${r.name}`.toLowerCase());

  return (pr) => !names || scope.includes(repoOf(pr));
}

/** To review, or to merge once each pull request is approved; nothing for a human when its agent merges it. */
function handOff(
  prs: PrRecord[],
  merges: (pr: PrRecord) => boolean,
): HumanWait["waitsFor"] | undefined {
  if (prs.length === 0 || !prs.every(approved)) {
    return "review";
  }

  return prs.some(merges) ? undefined : "merge";
}

const waitingPr = (core: Core, pr: PrRecord): WaitingPr => ({
  subject: core.prSubject(pr.ref),
  ref: pr.ref,
  title: pr.title,
  url: pr.url,
  approved: approved(pr),
});

const openPrsOf = (core: Core, key: string) =>
  [...core.prs.values()].filter((p) => p.ticket === key && isOpen(p) && !p.draft);

const agentOf = (core: Core, rec: TicketRecord) =>
  rec.assignee?.kind === "agent" ? rec.assignee.id : core.workers.get(rec.key);

const sinceOf = (rec: TicketRecord) => rec.statusSince ?? rec.updatedAt;

const live = (core: Core, status: string) =>
  [...core.tickets.values()].filter((t) => t.status === status && !t.goneAt);

/** Each ticket in review: handed back to a human to review, or to merge once its pull requests are approved. */
function reviews(core: Core, merges: (pr: PrRecord) => boolean): HumanWait[] {
  return live(core, "review").flatMap((rec) => {
    const prs = openPrsOf(core, rec.key);
    const waitsFor = handOff(prs, merges);
    return waitsFor
      ? [
          {
            waitsFor,
            ticket: rec,
            prs: prs.map((p) => waitingPr(core, p)),
            agent: agentOf(core, rec),
            humans: rec.requester ? [rec.requester] : [],
            since: sinceOf(rec),
          },
        ]
      : [];
  });
}

/** An agent's open pull request without a ticket, not a draft, with no request for changes standing. */
function loosePrs(core: Core, merges: (pr: PrRecord) => boolean): HumanWait[] {
  const loose = [...core.prs.values()].filter(
    (p) => !p.ticket && p.author.kind === "agent" && isOpen(p) && !p.draft && !changesRequested(p),
  );

  return loose.flatMap((pr) => {
    const waitsFor = handOff([pr], merges);
    return waitsFor
      ? [
          {
            waitsFor,
            prs: [waitingPr(core, pr)],
            agent: pr.author.person,
            humans: [],
            since: pr.changedAt ?? pr.updatedAt,
          },
        ]
      : [];
  });
}

/** Who a blocked ticket waits on, and since when: the human it is with, the one its question went to, or those asked. */
function answerOf(core: Core, book: QuestionBook, rec: TicketRecord): HumanWait | undefined {
  const asks = book.asksOn(rec.key);
  const base = {
    waitsFor: "answer" as const,
    ticket: rec,
    prs: [],
    agent: core.workers.get(rec.key),
    question: asks.at(-1)?.url,
  };

  if (rec.assignee?.kind === "human") {
    return { ...base, humans: [rec.assignee.id], since: sinceOf(rec) };
  }

  const escalated = book.escalatedTo(rec.key);
  if (escalated) {
    return { ...base, humans: [escalated.human], since: escalated.at };
  }

  const first = asks[0];
  return first
    ? {
        ...base,
        agent: first.agent,
        humans: [...new Set(asks.map((a) => a.human))],
        since: first.at,
      }
    : undefined;
}

/**
 * What waits on a human, oldest first: each ticket in review, each agent's open pull request without a ticket, and
 * each blocked ticket waiting on a human's answer. Derived from the tickets and pull requests, not from work items: an
 * agent's hand-back for review leaves its item done.
 */
export function humanWaits(core: Core, book: QuestionBook): HumanWait[] {
  const merges = agentsMerge(core.team);
  const answers = live(core, "blocked").flatMap((rec) => answerOf(core, book, rec) ?? []);
  return [...reviews(core, merges), ...loosePrs(core, merges), ...answers].toSorted(
    (a, b) => Date.parse(a.since) - Date.parse(b.since),
  );
}
