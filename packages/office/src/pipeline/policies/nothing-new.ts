import type { NoticeSeen, PolicyContext } from "@outstaff/policy";
import { noticePr } from "./notice-of.js";

/**
 * Why a merge round left nothing of the ticket open for review: its pull requests merged, none open, as when the human
 * merged it while the round ran. Undefined otherwise, and for any other round: one on a parent whose own pull request
 * merged may still put its sub-tickets in front of the human, with its words.
 */
function mergedOnly(ctx: PolicyContext, ticket: string): string | undefined {
  if (ctx.event.data["kind"] !== "merge") {
    return undefined;
  }

  const prs = ctx.state.pullRequestsOf(ticket);
  if (!prs.some((p) => p.state === "merged") || prs.some((p) => p.state === "open")) {
    return undefined;
  }

  return `nothing of ${ticket} is open for review: its pull requests merged (${prs.map((p) => noticePr(p).ref).join(", ")})`;
}

/** Whether the round found the ticket in review: its human had it to review already, whoever it is assigned to. */
const foundInReview = (before: unknown) =>
  typeof before === "object" &&
  before !== null &&
  (before as { status?: unknown }).status === "review";

/**
 * Why a hand-back puts nothing new in front of the human, decided from the state, not from the agent's words: the
 * round is a merge round and the ticket's pull requests are all merged with none open (the human merged it meanwhile);
 * or the round found the ticket in review already, and no pull request is open for review with a head they were not
 * told of (`data.notified`, the last notice about the ticket), such as a rebase that pushed nothing. Undefined when
 * there is something new.
 */
export function nothingNew(
  ctx: PolicyContext,
  ticket: string,
  seen: NoticeSeen,
): string | undefined {
  const merged = mergedOnly(ctx, ticket);
  if (merged) {
    return merged;
  }

  if (!foundInReview(ctx.event.data["before"])) {
    return undefined;
  }

  const heads = Object.entries(seen.prs);
  if (heads.length === 0) {
    return `${ticket} was in review already, and no pull request of it is open for review`;
  }

  const notified = ctx.event.data["notified"] as NoticeSeen | undefined;
  const told = notified?.human === seen.human ? notified.prs : undefined;
  return told && heads.every(([ref, head]) => told[ref] === head)
    ? `${ticket} was in review already, with the pull request heads ${seen.human} was told of`
    : undefined;
}
