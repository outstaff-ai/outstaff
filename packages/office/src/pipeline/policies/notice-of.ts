import type { WorkflowPr } from "@outstaff/core";
import type { NoticePr, NoticeSeen, PolicyContext, Proposal } from "@outstaff/policy";
import { underPeerReview } from "./peer-review.js";

export const drop = (reason: string): Proposal[] => [{ type: "drop", reason }];

/** A non-empty string, else undefined. */
export const said = (value: unknown) =>
  typeof value === "string" && value.trim() ? value : undefined;

/** A pull request as a notice links it. */
export const noticePr = (pr: WorkflowPr): NoticePr => ({
  ref: `${pr.ref.repo.owner}/${pr.ref.repo.name}#${pr.ref.number}`,
  ...(pr.url ? { url: pr.url } : {}),
  title: pr.title,
});

/** The ticket's pull requests open for review: open, and not drafts. */
export const openForReview = (ctx: PolicyContext, ticket: string) =>
  ctx.state.pullRequestsOf(ticket).filter((p) => p.state === "open" && !p.draft);

/** Why a review notice about the ticket waits: a peer reviews one of its pull requests open for review. */
export const heldFor = (ctx: PolicyContext, ticket: string) =>
  underPeerReview(ctx, openForReview(ctx, ticket));

/** The ticket's pull requests open for review, to link in the message. */
export const reviewPrs = (ctx: PolicyContext, ticket: string) =>
  openForReview(ctx, ticket).map(noticePr);

/** What a notice about the ticket puts in front of the human: the head of each pull request open for review. */
export const seenOf = (ctx: PolicyContext, ticket: string, human: string): NoticeSeen => ({
  human,
  prs: Object.fromEntries(openForReview(ctx, ticket).map((p) => [noticePr(p).ref, p.head ?? ""])),
});
