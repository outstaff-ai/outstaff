import type { PullRequestReview } from "@outstaff/core";
import { RE_REVIEW_KIND } from "#/pipeline/policies/re_review_to_reviewer.js";
import type { WorkItem } from "#/store/types.js";
import type { PrRecord } from "#/workstate/index.js";
import type { StaleReReviewDeps } from "./stale-re-review.types.js";

/** How long the check waits for the code host: it runs while the scheduler holds its queue. */
export const STALE_CHECK_TIMEOUT_MS = 10_000;

const short = (sha: string) => sha.slice(0, 7);

/** A login as the check compares it: lower-cased, without the "[bot]" an App has in REST but not in GraphQL. */
const loginKey = (login: string) => login.toLowerCase().replace(/\[bot\]$/, "");

/** Whether the review is a round of its reviewer's: it approves, requests changes or has text. */
const isRound = (r: PullRequestReview) => r.state !== "commented" || r.body.trim() !== "";

/** The team's agents by the key of their login. */
const agentsByKey = (deps: StaleReReviewDeps) =>
  new Map([...deps.agents].map(([login, handle]) => [loginKey(login), handle]));

/**
 * Whether the author answered after the round: a review of its own (a reply in a thread is one on the code host), a
 * comment on the pull request, or a reply in one of its review threads.
 */
async function answered(
  deps: StaleReReviewDeps,
  pr: PrRecord,
  round: PullRequestReview,
  reviews: PullRequestReview[],
): Promise<boolean> {
  const { repo, number } = pr.ref;
  const after = (x: { at: string; author: string }) =>
    Date.parse(x.at) > Date.parse(round.at) && loginKey(x.author) === loginKey(pr.author.login);

  if (reviews.some(after)) {
    return true;
  }

  if ((await deps.vcs.conversation(repo, number, { since: round.at })).some(after)) {
    return true;
  }

  const threads = await deps.vcs.reviewThreads(repo, number);
  return threads.some((t) => t.comments.some(after));
}

/**
 * Whether the pull request moved on since the round, as `re_review_to_reviewer` wakes on it: its head is not the
 * commit the round reviewed, someone who is not one of the team's agents approved it since (a trusted human's approval
 * over a request for changes), or the author answered since.
 */
async function movedOn(
  deps: StaleReReviewDeps,
  pr: PrRecord,
  round: PullRequestReview,
  reviews: PullRequestReview[],
): Promise<boolean> {
  const agents = agentsByKey(deps);
  const approvedSince = reviews.some(
    (r) =>
      r.state === "approved" &&
      !agents.has(loginKey(r.author)) &&
      Date.parse(r.at) > Date.parse(round.at),
  );

  if (round.commitSha !== pr.headSha || approvedSince) {
    return true;
  }

  return answered(deps, pr, round, reviews);
}

/** Why the person's re-review of the open pull request has nothing new to look at, read from the code host. */
async function nothingNew(
  deps: StaleReReviewDeps,
  person: string,
  pr: PrRecord,
): Promise<string | undefined> {
  const { reviews } = await deps.vcs.reviewState!(pr.ref.repo, pr.ref.number);
  const agents = agentsByKey(deps);
  const round = reviews.findLast((r) => agents.get(loginKey(r.author)) === person && isRound(r));
  if (!round || (await movedOn(deps, pr, round, reviews))) {
    return undefined;
  }

  return `Dropped: nothing new to re-review. ${person}'s latest review (${round.at}) is on the head, ${short(pr.headSha)}, and since then nothing was pushed, the author did not answer, and no human approved it.`;
}

/** The answer, or a failure once the code host took longer than the check waits. */
function bounded<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
  });

  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Whether the item is a re-review of a pull request the check reads: not one with a session, which carries an answer
 * to the reviewer's own question (or ran before), so it has something new; nor on a host that cannot list reviews.
 */
const checked = (deps: StaleReReviewDeps, item: WorkItem) =>
  item.kind === RE_REVIEW_KIND &&
  item.subject?.type === "pr" &&
  !item.sessionId &&
  deps.vcs.reviewState !== undefined;

/**
 * The start-time check of a queued `re_review` (decision 0045): why it must not start, because nothing moved the pull
 * request on since the reviewer's latest round, such as a round queued for the same push and replies while the round
 * that answered them ran. Dropped before it is offered, it costs no run and no round. Undefined for any other item,
 * one that carries an answer to the reviewer's question (a follow-up round with the session it asked from), a pull
 * request that is not open, a code host that cannot list reviews, or one that cannot be read now or in time (it runs).
 */
export function staleReReview(deps: StaleReReviewDeps, timeoutMs = STALE_CHECK_TIMEOUT_MS) {
  return async (item: WorkItem): Promise<string | undefined> => {
    if (!checked(deps, item)) {
      return undefined;
    }

    const pr = (await deps.store.getSubject("pr", item.subject!.ref))?.data as PrRecord | undefined;
    if (pr?.state !== "open") {
      return undefined;
    }

    return bounded(nothingNew(deps, item.person, pr), timeoutMs).catch((error: unknown) => {
      deps.logger.warn("could not read the reviews of a pull request; the re-review runs", {
        item: item.id,
        pr: item.subject!.ref,
        error: String(error),
      });

      return undefined;
    });
  };
}
