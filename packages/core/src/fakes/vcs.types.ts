import type {
  BranchRule,
  Check,
  ConversationEntry,
  MergeOptions,
  PullRequest,
  PullRequestReview,
  ReactionTarget,
  RepoRef,
  ReviewInlineComment,
  ReviewThread,
  Vcs,
  VcsEvent,
  VcsPermission,
} from "#/ports/index.js";
import type { VcsSeed } from "#/contracts/seeds.js";
import type { EventLog } from "./util.js";

export type FakeBranchRule = BranchRule;

export interface StoredPr {
  pr: PullRequest;
  mergeable: PullRequest["mergeable"][];
  threads: ReviewThread[];
  reviews: Map<string, ReviewInlineComment[]>;
  conversation: ConversationEntry[];
  reviewList: PullRequestReview[];
  requested: Set<string>;
  required: Set<string>;
}

/** The commits of the branches, by repository key: what `branchHead` and `contains` read. */
export interface FakeHistory {
  /** A commit on top of the branch's head, or of `from`, which rewrites the branch. */
  commit(repo: string, branch: string, from?: string): string;

  /** The merge commit of `head` into the branch. */
  merge(repo: string, branch: string, head: string): string;

  /** The branch's head; `not_found` for a branch nothing landed on. */
  head(repo: string, branch: string): string;
  contains(sha: string, ancestor: string): boolean;
}

/** The state of one fake vcs and the helpers over it, shared by its seed, reads and writes. */
export interface FakeVcsState {
  host: string;
  now: () => Date;
  self: string;
  retries: number;
  prs: Map<string, Map<number, StoredPr>>;
  checks: Map<string, Check[]>;
  logs: Map<string, NonNullable<Parameters<VcsSeed["check"]>[2]["log"]>["steps"]>;
  perms: Map<string, VcsPermission>;
  log: EventLog<VcsEvent>;
  counters: { event: number; sha: number; thread: number; comment: number; review: number };

  // Conversation comments by id, and who reacted with what to a comment (`kind:id` -> `login:reaction`).
  conversation: Map<string, string>;
  reactions: Map<string, Set<string>>;
  mergeSettings: Map<string, MergeOptions>;

  /** The protection rules of each repository's default branch, by repository key. */
  branchRules: Map<string, FakeBranchRule[]>;
  defaultBranch: string;
  defaultRepo: RepoRef;
  links: Vcs["links"];
  reactionKey: (repo: RepoRef, t: ReactionTarget) => string;
  knows: (repo: RepoRef, t: ReactionTarget) => boolean;
  key: (r: RepoRef) => string;
  withHost: (r: RepoRef) => RepoRef;
  newSha: () => string;
  history: FakeHistory;
  emit: (
    type: VcsEvent["type"],
    repo: RepoRef,
    number: number,
    actor: string,
    data?: Record<string, unknown>,

    /** The object's key, for a comment or a review: the same however often the object is reported. */
    externalId?: string,
  ) => void;
  need: (repo: RepoRef, number: number) => StoredPr;
  read: (s: StoredPr) => PullRequest;
  noteComment: (repo: RepoRef, number: number, id: string, author: string, body: string) => void;
  touch: (s: StoredPr) => void;
  settingsOf: (repo: RepoRef) => MergeOptions;

  /** Records a submitted review: it answers a request for that reviewer and is listed for `reviewState`. */
  record: (
    s: StoredPr,
    review: Pick<PullRequestReview, "id" | "author" | "state" | "body">,
  ) => void;
  grant: (repo: RepoRef, level: "write" | "read") => void;
}

export type VcsReads = Pick<
  Vcs,
  | "credentials"
  | "listPullRequests"
  | "getPullRequest"
  | "checks"
  | "branchHead"
  | "contains"
  | "checkLog"
  | "checkLink"
  | "reviewThreads"
  | "conversation"
  | "reviewComments"
  | "resolveThread"
  | "reviewState"
  | "requiredChecks"
  | "mergeOptions"
  | "mergeRequirements"
  | "diff"
  | "changedFiles"
  | "permission"
  | "events"
>;

export type VcsWrites = Pick<
  Vcs,
  | "openPullRequest"
  | "updatePullRequest"
  | "submitReview"
  | "mergePullRequest"
  | "replyToThread"
  | "commentOnPullRequest"
  | "react"
>;
