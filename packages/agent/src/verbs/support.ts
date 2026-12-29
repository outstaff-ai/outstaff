import {
  PEER_REVIEW_KINDS,
  PortError,
  createTicketLinker,
  parseRepoUrl,
  type Knowledge,
  type PortName,
  type RepoRef,
  type TicketLinker,
  type Tracker,
  type Vcs,
} from "@outstaff/core";
import type { Filed, OfficeClient } from "./office.types.js";
import type { AgentEnv, Round } from "./types.js";

/** The one formatter outgoing text goes through: ticket keys linked, links on the tracker's or knowledge host guarded. */
export function ticketLinker(env: AgentEnv): TicketLinker {
  return createTicketLinker(env.team, env.tracker, {
    knowledge: env.knowledge,
    flag: (message) => env.log?.warn(message),
  });
}

function need<T>(env: AgentEnv, port: PortName, impl: T | undefined, label: string): T {
  if (impl !== undefined) {
    return impl;
  }

  const reason = env.unavailable?.[port];
  throw new PortError("unsupported", reason ?? `no ${label} configured for this team`);
}

export const requireTracker = (env: AgentEnv): Tracker =>
  need(env, "tracker", env.tracker, "tracker");

export const requireKnowledge = (env: AgentEnv): Knowledge =>
  need(env, "knowledge", env.knowledge, "knowledge base");

export const requireVcs = (env: AgentEnv): Vcs => need(env, "vcs", env.vcs, "code host");

/** What an office verb says without an office connection, as the shell's `ost` has none. */
export const NO_OFFICE = "not connected to an office";

export function requireOffice(env: AgentEnv): OfficeClient {
  if (!env.office) {
    throw new PortError("unavailable", NO_OFFICE);
  }

  return env.office;
}

/**
 * What started the round when another agent did: a teammate's question (`ost ask`), an unblock, an agent's mention, a
 * teammate's pull request to review.
 */
const STARTED_BY_AGENT: Record<string, string> = {
  review: "a review of a teammate's pull request",
  re_review: "a review of a teammate's pull request",
  question: "a teammate's question",
  unblock: "an unblock, started by a teammate's blocked hand-back",
  reconcile: "the office's sweep of the board",
  capacity: "the office's look at the backlog when the team has capacity",
  initiative_done: "the office's report that an initiative finished",
};

function startedByAgent(round: Round): string | undefined {
  if (round.kind === "asked") {
    return round.trigger === "human" ? undefined : "a teammate's mention";
  }

  return STARTED_BY_AGENT[round.kind];
}

/**
 * A round on a ticket in backlog, other than a chat session: the ticket is planned for later, not started. Work a chat
 * session attached or filed comes without the ticket's status, as a human asked for it.
 */
const onBacklog = (round: Round) => round.ticketStatus === "backlog" && round.kind !== "chat";

/**
 * A pull request for a ticket assigned to the agent is not new work, whatever started the round: a human asked for the
 * work when they filed or assigned the ticket. Not in an unblock, though: the PM holds the ticket only to unblock it.
 */
const continuesOwnTicket = (round: Round, what: string) =>
  what === "open a pull request" && round.assignedToYou === true && round.kind !== "unblock";

/** What a round another agent started does instead of the work. */
const PROPOSE_INSTEAD =
  "Put the proposal to a trusted human instead: comment it on the ticket (what, why, and your recommendation); then hand back.";

/** What a question round does instead: the asker files what its approved ticket needs from its own round. */
const ANSWER_INSTEAD =
  "Say it in your answer instead. Work the asker's approved ticket needs (a dependency, a split, a piece for another role) is part of that ticket, not new work: tell the asker to file it from its own round, by role, with --blocks <its ticket> and what was agreed. Only new scope, which no approved ticket asked for, goes to a trusted human: the asker takes it to one. Then hand back.";

/**
 * Only a trusted human starts new work. A round another agent started (a question, an unblock, an agent's mention)
 * may answer, comment, route existing work and hand back, but files no ticket and opens no pull request; it puts the
 * proposal to a trusted human instead. Work an approved ticket needs is not new work, though: a question's answer
 * tells the asker to file it from its own round on that ticket. A pull request for the agent's own assigned ticket is the exception: the ticket
 * is its to work on. A round on a ticket in backlog (a comment or a mention on it) files and opens nothing either:
 * the work starts when a human moves the ticket on, or asks for it; a human's ask is met by assigning the ticket and
 * moving it to ready, for its assignee's own round. Other rounds a human started, and work on an
 * assigned ticket, are not limited.
 */
export function requireHumanStarted(env: AgentEnv, what: "file a ticket" | "open a pull request") {
  const round = env.round;
  const from = round && !continuesOwnTicket(round, what) && startedByAgent(round);
  if (from) {
    throw new PortError(
      "forbidden",
      `This round is ${from}, not a trusted human's request, so it does not ${what}: only a trusted human starts new work, and a teammate's question, mention or approval is not their confirmation. ${round.kind === "question" ? ANSWER_INSTEAD : PROPOSE_INSTEAD}`,
    );
  }

  if (round && onBacklog(round)) {
    throw new PortError(
      "forbidden",
      `This round is on a ticket in backlog, so it does not ${what}: backlog is work planned for later, and it starts only when a trusted human moves the ticket to ready or active, or asks for the work. When a trusted human asked for it in this round, assign the ticket as they asked and move it to ready instead: its assignee starts the work in a round of its own. Otherwise answer the comment or update the ticket (its description, its plan, a proposal). Then hand back. Backlog is not a blocker: hand back silent, or with the answer, never blocked.`,
    );
  }
}

/**
 * A review round only reads and reviews: the pull request under review is its author's to change, and the round
 * changes no other (decision 0030).
 */
export function requireNotReviewing(env: AgentEnv, what: string) {
  if (PEER_REVIEW_KINDS.includes(env.round?.kind ?? "")) {
    throw new PortError(
      "forbidden",
      `This round reviews a teammate's pull request, so it does not ${what}: a review is read-only. Comment and give your verdict with ost pr review; the author makes the changes.`,
    );
  }
}

/** What a chat session is told after it filed work. The agent posts the reply, and where the work went, itself. */
export const filedLine = (f: Filed) =>
  f.work.length > 0
    ? `Filed as work item ${f.item.id}. You are busy, so it runs next, after the work running now; your agent tells the requester, who may move it. Finish with a short note.`
    : `Filed as work item ${f.item.id}. It starts now. Finish with a short note.`;

const sameRepo = (a: RepoRef, b: RepoRef) =>
  a.owner.toLowerCase() === b.owner.toLowerCase() && a.name.toLowerCase() === b.name.toLowerCase();

/** A repo of the team by its name in team.yaml, by `owner/name` (how `ost work` shows a pull request) or by `host/owner/name`; anything else is refused. */
export function resolveRepo(env: AgentEnv, ref: string): Required<RepoRef> {
  const byName = env.team.repos.find((r) => r.name === ref);
  if (byName) {
    return parseRepoUrl(byName.url);
  }

  const short = /^([^/\s]+)\/([^/\s]+)$/.exec(ref);
  const named = short
    ? env.team.repos
        .map((r) => parseRepoUrl(r.url))
        .find((r) => sameRepo(r, { owner: short[1]!, name: short[2]! }))
    : undefined;

  if (named) {
    return named;
  }

  let parsed: Required<RepoRef> | undefined;
  try {
    parsed = parseRepoUrl(ref);
  } catch {
    parsed = undefined;
  }

  const known = parsed
    ? env.team.repos.map((r) => parseRepoUrl(r.url)).find((r) => sameRepo(r, parsed))
    : undefined;

  if (!known) {
    const names = env.team.repos.map((r) => r.name).join(", ");
    throw new PortError("not_found", `"${ref}" is not a repository of this team (${names}).`);
  }

  return known;
}

export const repoLabel = (r: RepoRef) => `${r.owner}/${r.name}`;
