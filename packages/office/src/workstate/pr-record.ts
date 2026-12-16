import type { PrVerdict, PullRequest, Vcs } from "@outstaff/core";
import type { PrFacts, PrLive } from "./core.types.js";
import type { AgentReview, AgentReviewRecord } from "./review-rounds.types.js";
import { ciOf } from "./derive.js";
import { handedOf } from "./handed.js";
import type { PrRecord } from "./types.js";

/**
 * The paths the pull request changes, when they are wanted: read again only when its head moved since the previous
 * record, else kept.
 */
async function filesOf(
  vcs: Vcs,
  pr: PullRequest,
  prev: PrRecord | undefined,
  wanted: boolean,
): Promise<string[] | undefined> {
  if (!wanted || !vcs.changedFiles) {
    return undefined;
  }

  return prev?.files && prev.headSha === pr.head.sha
    ? prev.files
    : vcs.changedFiles(pr.repo, pr.number);
}

/**
 * Checks and review threads of an open pull request, read from the code host; and the paths it changes when `files`
 * says they are wanted.
 */
export async function readLive(
  vcs: Vcs,
  pr: PullRequest,
  prev: PrRecord | undefined,
  files = false,
): Promise<PrLive> {
  const [found, threads, changed] = await Promise.all([
    vcs.checks(pr.repo, pr.head.sha),
    vcs.reviewThreads(pr.repo, pr.number),
    filesOf(vcs, pr, prev, files),
  ]);

  return {
    checks: found.map((c) => ({ name: c.name, status: c.status })),
    links: new Map(
      found.map((c) => [c.name, { url: c.url, ...(c.summary ? { summary: c.summary } : {}) }]),
    ),
    unresolved: threads.filter((t) => !t.resolved).length,
    ...(changed ? { files: changed } : {}),
  };
}

/** A finished pull request is not read again: it keeps what was last seen of it. */
export function keptLive(prev: PrRecord | undefined): PrLive {
  return {
    checks: prev?.checks ?? [],
    links: new Map(),
    unresolved: prev?.unresolvedThreads ?? 0,
    ...(prev?.files ? { files: prev.files } : {}),
  };
}

/** A new verdict replaces the same reviewer's earlier one. */
export function mergeVerdicts(
  prev: PrVerdict[] | undefined,
  verdict: PrVerdict | undefined,
): PrVerdict[] | undefined {
  return verdict ? [...(prev ?? []).filter((v) => v.actor !== verdict.actor), verdict] : prev;
}

/** A new round of an agent's review sets its state and counts once, however often it is read. */
export function mergeAgentReviews(
  prev: AgentReviewRecord[] | undefined,
  round: AgentReview | undefined,
): AgentReviewRecord[] | undefined {
  const known = prev?.find((r) => r.actor === round?.actor);
  if (!round || known?.ids.includes(round.id)) {
    return prev;
  }

  const next = { actor: round.actor, state: round.state, ids: [...(known?.ids ?? []), round.id] };
  return [...(prev ?? []).filter((r) => r.actor !== round.actor), next];
}

const agentReviewsOf = (prev: PrRecord | undefined, facts: PrFacts) => {
  const agentReviews = mergeAgentReviews(prev?.agentReviews, facts.agentReview);
  return agentReviews ? { agentReviews } : {};
};

/** The review state, verdicts and agents' review rounds, the new ones over those of the previous record. */
function reviews(prev: PrRecord | undefined, facts: PrFacts) {
  const review = facts.review ?? prev?.review;
  const verdicts = mergeVerdicts(prev?.verdicts, facts.verdict);
  return {
    ...(review ? { review } : {}),
    ...(verdicts?.length ? { verdicts } : {}),
    ...agentReviewsOf(prev, facts),
  };
}

/**
 * What a record keeps from the previous one: the pull request it is stacked on, the checks of its merge, and the step
 * the agent takes once it merges.
 */
const carried = (prev: PrRecord | undefined) => ({
  ...(prev?.stackedOn ? { stackedOn: prev.stackedOn } : {}),
  ...(prev?.mergeChecks ? { mergeChecks: prev.mergeChecks } : {}),
  ...(prev?.afterMerge ? { afterMerge: prev.afterMerge } : {}),
});

/** Since when it waits on a human, from the previous record while that holds (see `handedOf`). */
function handed(pr: PullRequest, reviewed: Pick<PrRecord, "verdicts">, prev: PrRecord | undefined) {
  const at = handedOf(pr, reviewed, prev?.handed);
  return at ? { handed: at } : {};
}

export function toPrRecord(
  pr: PullRequest,
  prev: PrRecord | undefined,
  facts: PrFacts,
  now: string,
): PrRecord {
  const reviewed = reviews(prev, facts);
  return {
    ref: { repo: pr.repo, number: pr.number },
    title: pr.title,
    url: pr.url,
    headRef: pr.head.ref,
    headSha: pr.head.sha,
    baseRef: pr.base.ref,
    ...(pr.base.sha ? { baseSha: pr.base.sha } : {}),
    draft: pr.draft,
    state: pr.state,
    // A finished pull request has no mergeability worth reporting.
    mergeable: pr.state === "open" ? pr.mergeable : (prev?.mergeable ?? pr.mergeable),
    author: {
      login: pr.author.login,
      kind: pr.author.kind,
      ...(facts.person ? { person: facts.person } : {}),
    },
    checks: facts.checks,
    ci: ciOf(facts.checks),
    unresolvedThreads: facts.unresolved,
    ...reviewed,
    ...(facts.files ? { files: facts.files } : {}),
    ...(facts.ticket ? { ticket: facts.ticket } : {}),
    ...carried(prev),
    ...handed(pr, reviewed, prev),
    updatedAt: now,
  };
}

/** The data of a `pr.ci_failed` event: the failing checks, with their links where known. */
export function ciFailure(checks: PrRecord["checks"], links: PrLive["links"]) {
  const failed = checks.filter((c) => c.status === "failure");
  return {
    failing: failed.map((c) => c.name),
    checks: failed.map((c) => ({ name: c.name, ...links.get(c.name) })),
  };
}
