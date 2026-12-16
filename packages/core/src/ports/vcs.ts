import type { Links } from "./links.js";
import type { MergeMethod, MergeOptions, MergeRequirements, MergeResult } from "./vcs-merge.js";
import type { RepoRef } from "./types.js";
import type { Check, CheckLog, CheckReadOptions } from "./vcs-checks.js";
import type { CredentialUse, HostCli } from "./vcs-cli.js";
import type { ReviewThread } from "./vcs-threads.js";
import type { PullRequestImage, StoredImage } from "./vcs-images.js";
import type { Reaction, ReactionTarget, VcsEvent, VcsEventPage } from "./vcs-events.js";

export interface PullRequest {
  repo: RepoRef;
  number: number;
  title: string;
  body: string;
  url: string;
  author: { login: string; kind: "human" | "agent" | "bot" };
  head: { ref: string; sha: string };

  /** `sha` is the base commit the host compares the pull request against, when it reports one. */
  base: { ref: string; sha?: string };
  state: "open" | "closed" | "merged";
  draft: boolean;
  mergeable: "clean" | "conflicting" | "unknown";

  /** The host merges it on its own once the repository's rules are met (auto-merge or a merge queue entry). */
  autoMerge?: boolean;

  /** For a merged one: the commit the merge made on the base branch, whose checks run after the merge. */
  mergeCommitSha?: string;
  updatedAt: string;
}

/** One inline comment of a submitted review. */
export interface ReviewInlineComment {
  id: string;
  path: string;
  line?: number;
  body: string;
  url?: string;

  /** The review thread the comment opened or belongs to, when the host reports one. */
  threadId?: string;
}

/** One entry of a pull request's conversation: a comment on it, or the summary of a submitted review. */
export interface ConversationEntry {
  /** Unique within the pull request. Only for telling entries apart; the order is by `at`. */
  id: string;
  kind: "comment" | "review";

  /** Login as the host reports it (an App is `name[bot]`). */
  author: string;

  /** When the host recorded it: the comment's creation or the review's submission (ISO-8601). */
  at: string;
  url: string;
  body: string;

  /** For a review: approved, changes_requested, commented or dismissed. */
  state?: string;
}

/** One submitted review of a pull request: a verdict, or a comment without one. */
export interface PullRequestReview {
  id: string;

  /** Login as the host reports it (an App is `name[bot]`). */
  author: string;
  state: "approved" | "changes_requested" | "commented" | "dismissed";

  /** When the host recorded the submission (ISO-8601). */
  at: string;

  /** Its summary: empty for a reply in a review thread, or for a verdict given without words. */
  body: string;

  /** The commit the review was written against, when the host reports it. */
  commitSha?: string;
}

export interface PullRequestReviewState {
  /** Submitted reviews, oldest first. Pending (unsubmitted) reviews are not here. */
  reviews: PullRequestReview[];

  /** Logins asked to review who have not done so (or whose review was dismissed and re-requested). */
  requestedReviewers: string[];
}

export interface NewPullRequest {
  /** Branch with the changes; it must already be pushed. */
  head: string;

  /** Defaults to the repo's default branch. */
  base?: string;
  title: string;
  body: string;
  draft?: boolean;
}

export interface PullRequestUpdate {
  title?: string;
  body?: string;
  base?: string;
  draft?: boolean;
}

export type ReviewVerdict = "approve" | "request_changes" | "comment";

export interface ReviewComment {
  path: string;
  line: number;
  body: string;
}

export interface Review {
  verdict: ReviewVerdict;
  body: string;
  comments?: ReviewComment[];
}

export type VcsPermission = "admin" | "write" | "read" | "none";

export interface Vcs {
  links: Pick<Links, "pr" | "commit" | "thread">;

  /**
   * A short-lived token for one repository at `access`. `use` says what it is for (`git` when left out): a `cli` token
   * carries what the identity's App is granted there, for one run of `hostCli`.
   */
  credentials(
    person: string,
    repo: RepoRef,
    access: "read" | "write",
    use?: CredentialUse,
  ): Promise<{ token: string; expiresAt: string; author?: { name: string; email: string } }>;

  /** The code host's CLI, for adapters whose host has one; the agent wraps it with per-call `cli` credentials. */
  hostCli?: HostCli;
  listPullRequests(
    repo: RepoRef,
    filter?: { state?: "open" | "all"; author?: string },
  ): Promise<PullRequest[]>;

  /** With `waitForMergeable` an `unknown` mergeability is retried a few times. */
  getPullRequest(
    repo: RepoRef,
    number: number,
    opts?: { waitForMergeable?: boolean },
  ): Promise<PullRequest>;
  checks(repo: RepoRef, sha: string, opts?: CheckReadOptions): Promise<Check[]>;

  /**
   * The commit a branch points at now (read grant, the office's identity); `not_found` for an unknown branch.
   * Adapters leave it out together with `contains`, and then nothing follows a branch's later commits.
   */
  branchHead?(repo: RepoRef, branch: string): Promise<string>;

  /** Whether `ancestor` is in the history of `sha`, or is `sha` (read grant, the office's identity). */
  contains?(repo: RepoRef, sha: string, ancestor: string): Promise<boolean>;

  /**
   * The failed steps of a check and the last `tail` lines (default 200) of each, for a check with a `logId`.
   * Secrets are masked. `forbidden` when the person's credentials cannot read logs; `not_found` for an unknown log.
   * Adapters whose host has no step logs leave it out.
   */
  checkLog?(repo: RepoRef, logId: string, opts?: { tail?: number }): Promise<CheckLog>;

  /**
   * The repository and `logId` a check's link points at (a `Check.url`, or for GitHub the link of an Actions job), so
   * `checkLog` can read it; undefined for a link that is not one of this host's checks with a log. Reads nothing.
   * Adapters with `checkLog` have it.
   */
  checkLink?(url: string): { repo: RepoRef; logId: string } | undefined;
  reviewThreads(repo: RepoRef, number: number): Promise<ReviewThread[]>;

  /**
   * The conversation of a pull request, oldest first by time: comments on it and the summaries of submitted
   * reviews (their inline comments are in `reviewThreads`). Reviews that only carry inline comments (no summary and
   * no verdict) and reviews not yet submitted are left out. `since` keeps entries at or after that time; `limit`
   * keeps the newest `limit` of those, still oldest first.
   */
  conversation(
    repo: RepoRef,
    number: number,
    opts?: { since?: string; limit?: number },
  ): Promise<ConversationEntry[]>;

  /**
   * The inline comments of one submitted review, oldest first, each with its thread when there is one.
   * `not_found` unless the review belongs to that pull request.
   */
  reviewComments(repo: RepoRef, number: number, reviewId: string): Promise<ReviewInlineComment[]>;

  /**
   * Resolves only when the last comment in the thread is `asLogin`'s. Without `asLogin` the adapter uses its own
   * identity (for example the container's own App bot), so callers need not know their login on the host.
   */
  resolveThread(
    repo: RepoRef,
    threadId: string,
    asLogin?: string,
  ): Promise<{ resolved: boolean; reason?: string }>;

  /**
   * The write operations act as the person this port instance belongs to (an agent's own identity, never the
   * office's) and refuse with `forbidden` when that person lacks a write grant on the repo.
   * Refuses (`invalid`) a `head` equal to the default branch.
   */
  openPullRequest(repo: RepoRef, input: NewPullRequest): Promise<PullRequest>;
  updatePullRequest(repo: RepoRef, number: number, patch: PullRequestUpdate): Promise<PullRequest>;

  /** A read grant is enough. Refuses (`forbidden`) reviewing one's own pull request. */
  submitReview(repo: RepoRef, number: number, review: Review): Promise<void>;

  /** Needs a write grant. `not_found` unless the thread belongs to that pull request. */
  replyToThread(repo: RepoRef, number: number, threadId: string, body: string): Promise<void>;

  /** A top-level comment on the pull request conversation; resolves with its link. Needs a write grant. */
  commentOnPullRequest(repo: RepoRef, number: number, body: string): Promise<{ url: string }>;

  /**
   * Capability `vcs.images`. Stores an image for a pull request, as the person this port instance belongs to, where
   * the host's markdown renders it, and returns its link for the description or a comment. A file of the same name
   * for the same pull request replaces the earlier one. Needs a write grant. Takes a png, jpeg, gif or webp of at most
   * 10 MB whose name ends in its type's extension (`invalid` otherwise); `not_found` for an unknown pull request.
   */
  storeImage?(repo: RepoRef, number: number, image: PullRequestImage): Promise<StoredImage>;

  /**
   * Adds the reaction as the person this port instance belongs to. Adding one that is already there is not an
   * error and adds nothing. Needs a write grant; `not_found` for an unknown comment.
   */
  react(repo: RepoRef, target: ReactionTarget, reaction: Reaction): Promise<void>;

  /**
   * Merge support, for adapters with the `vcs.merge` capability; leave all seven out otherwise.
   *
   * `reviewState`: the submitted reviews and the reviewers still asked (read grant).
   * `requiredChecks`: the checks the host requires of this pull request before it merges, at its head, with
   * their status; empty when it requires none (read grant).
   * `mergeOptions`: the merge queue and the direct merge methods the repository allows for `base` (read grant).
   * `mergePullRequest`: queues or merges as the person this port instance belongs to (write grant). `sha` is
   * the head the caller checked; a head that moved is refused (`conflict`). The host's protection and
   * rulesets stay the final gate: what it refuses is `invalid` or `conflict` with the host's reason, never bypassed.
   * `mergeRequirements`: what the host requires before anything merges into the repository's default branch, from
   * all of its protection rules (read grant, the office's identity).
   * `enableAutoMerge`: turns on the host's auto-merge as the person this port instance belongs to (write grant), so
   * the host merges the pull request with the repository's own method once its rules are met; on a branch with a
   * merge queue it joins the queue then. `enqueue`: adds the pull request to the merge queue now, as that person
   * (write grant), including a pull request of a stack. Neither merges past the host's rules.
   */
  reviewState?(repo: RepoRef, number: number): Promise<PullRequestReviewState>;
  requiredChecks?(repo: RepoRef, number: number): Promise<Check[]>;
  mergeOptions?(repo: RepoRef, base: string): Promise<MergeOptions>;
  mergeRequirements?(repo: RepoRef): Promise<MergeRequirements>;
  enableAutoMerge?(repo: RepoRef, number: number): Promise<void>;
  enqueue?(repo: RepoRef, number: number): Promise<void>;
  mergePullRequest?(
    repo: RepoRef,
    number: number,
    input: { method: MergeMethod; sha: string },
  ): Promise<MergeResult>;

  /** The unified diff of the pull request (read grant). */
  diff(repo: RepoRef, number: number): Promise<string>;

  /** The paths a pull request changes (a rename by both), with the office's credentials; optional. */
  changedFiles?(repo: RepoRef, number: number): Promise<string[]>;

  /** For the trust model. */
  permission(repo: RepoRef, login: string): Promise<VcsPermission>;

  /**
   * The new events of `repos` since `cursor`. A repository that cannot be read (`not_found`, `forbidden`) does not
   * fail the poll: it is reported in `unread` and the others are read. An unread repository, and one left out of
   * `repos`, keeps its place in the cursor, so a later poll that includes it reads on from there. A failure of the
   * host itself (`rate_limited`, `unavailable`, ...) still throws, and so does a poll that could read none of
   * `repos`: refused credentials look like every repository refusing.
   */
  events(repos: RepoRef[], cursor?: string): Promise<VcsEventPage>;

  /**
   * Webhook mode: verify the delivery (signature) and turn it into events; return `[]` for deliveries to ignore.
   * Throws `forbidden` when verification fails and `invalid` for a malformed body. Adapters without webhook
   * support leave it out.
   */
  parseWebhook?(headers: Record<string, string | undefined>, body: string): Promise<VcsEvent[]>;
}
