import type {
  Issue,
  Logger,
  PrRef,
  PrVerdict,
  RepoRef,
  TeamConfig,
  Tracker,
  Vcs,
  WorkflowEvent,
} from "@outstaff/core";
import type { Store, WorkItem } from "#/store/index.js";
import type { Clock } from "#/types.js";
import type { AgentReview } from "./review-rounds.types.js";
import type { DocLink, DocRecord, PrRecord, TicketRecord, WorkstateHandler } from "./types.js";

/** A person's work items on one ticket: whether one is still open, and when the latest was created. */
export interface Pickup {
  /** An item is queued, running, waiting or blocked. */
  open: boolean;

  /** When the latest item was created (ISO-8601). */
  at: string;

  /** When an item was last updated (ISO-8601): the work went on until then. */
  until: string;
}

/** One agent's work item on a ticket, from when it was queued until it was last updated (ISO-8601). */
export interface TicketWork {
  person: string;
  kind: string;
  status: WorkItem["status"];
  from: string;
  to: string;
}

/** A synthetic event the work state recorded and still has to deliver. */
export interface Fresh {
  event: WorkflowEvent;
  externalId: string;
}

/** What one apply, rescan or catch-up raised. */
export interface RefreshCtx {
  fresh: Fresh[];
}

/** The work state's configuration and in-memory records, shared by its parts. */
export interface WorkstateCore {
  store: Store;
  vcs: Vcs;
  tracker: Tracker | undefined;
  team: TeamConfig;
  clock: Clock;
  logger: Logger;
  retentionMs: number;
  repos: RepoRef[];

  /** Agent handles by code host login (lower case). */
  vcsPeople: Map<string, string>;

  /** Agent handles by tracker identity. */
  trackerPeople: Map<string, string>;
  prs: Map<string, PrRecord>;
  tickets: Map<string, TicketRecord>;
  docs: Map<string, DocRecord>;

  /** Who last worked on each ticket. */
  workers: Map<string, string>;

  /** Tickets whose latest work item ended as a hand-back as done. */
  handedBack: Set<string>;

  /** Each ticket's work items that were offered, of every agent and kind. */
  work: Map<string, TicketWork[]>;

  /** Each person's work on each ticket, by `pickupKey`. */
  pickups: Map<string, Pickup>;

  /** Each ticket's silent hand-backs that nothing from anyone else followed: when, by agent (see `silenced.ts`). */
  silenced: Map<string, Map<string, string>>;

  /** Keys that looked like tickets but that the tracker does not know. */
  notTickets: Set<string>;
  handlers: WorkstateHandler[];
  sameRepo(a: RepoRef, b: RepoRef): boolean;
  prSubject(pr: PrRef): string;

  /** The `ticket_link` patterns of the repository, or of every repository without one. */
  ticketLinks(repo?: RepoRef): string[];
}

export interface TicketOps {
  saveTicket(rec: TicketRecord): Promise<void>;

  /** A changed status counts from when the event says the change happened, else the ticket's last update. */
  toTicket(issue: Issue, prev?: TicketRecord, event?: WorkflowEvent): TicketRecord;
  refreshTicket(key: string, event?: WorkflowEvent): Promise<void>;

  /** Whether the key is a ticket the tracker has, reading it once if it is not known yet. */
  ensureTicket(key: string): Promise<boolean>;

  /** The latest trusted human wins; events are ordered by when they happened, never by id. */
  withRequester(rec: TicketRecord, requester: string, event: WorkflowEvent): TicketRecord;
}

/** What closed a ticket, as far as the work state knows: the event that moved it, or who changed it. */
export interface Closing {
  event?: WorkflowEvent | undefined;
  by?: WorkflowEvent["actor"] | undefined;
}

export interface UnblockOps {
  /**
   * Reads the ticket again, like `refreshTicket`. When that finds it just closed, raises `ticket.closed` on it and
   * `ticket.unblocked` on each ticket it blocks that is blocked and has no open blocker left.
   */
  refreshAndUnblock(ctx: RefreshCtx, key: string, closing?: Closing): Promise<void>;

  /**
   * When the pull request just opened for review (`prev` is the record before), reads its ticket again and raises
   * `ticket.unblocked` on each blocked ticket it blocks whose open blockers all have a pull request open for review,
   * with those pull requests to stack on.
   */
  stackDependents(ctx: RefreshCtx, pr: PrRecord, prev: PrRecord | undefined): Promise<void>;
}

/** What is read from the code host about an open pull request beside the pull request itself. */
export interface PrLive {
  checks: PrRecord["checks"];

  /** Each check's link and summary, by check name; only failure events carry them. */
  links: Map<string, { url: string; summary?: string }>;
  unresolved: number;

  /** The paths it changes as of its head, when they are read (`PrRecord.files`). */
  files?: string[] | undefined;
}

/** What a pull request record is built from beside the pull request and the previous record. */
export interface PrFacts {
  checks: PrRecord["checks"];
  unresolved: number;
  person: string | undefined;
  ticket: string | undefined;
  review: string | undefined;
  verdict: PrVerdict | undefined;
  agentReview?: AgentReview | undefined;
  files?: string[] | undefined;
}

/** How a pull request is refreshed. */
export interface RefreshPrOptions {
  /** A pull request seen for the first time sets the baseline instead of raising events. */
  baseline?: boolean;

  /** Wait for the code host to work out mergeability. */
  wait?: boolean;

  review?: string;
  verdict?: PrVerdict;
  agentReview?: AgentReview;

  /** A `pr.merged` asked for the read: the merge is news even when the pull request is first seen merged. */
  merged?: boolean;
}

export interface PrOps {
  /** Reads the pull request again; one outside the team's repositories is left alone. */
  refreshPr(ctx: RefreshCtx, ref: PrRef, o?: RefreshPrOptions): Promise<void>;
  ticketOfDraft(
    draft: { headRef: string; title: string; body?: string },
    prev?: PrRecord,
    repo?: RepoRef,
  ): Promise<string | undefined>;

  /** Raises `pr.base_merged` for an open pull request that was stacked on the branch of the merged one. */
  raiseBaseMerged(ctx: RefreshCtx, rec: PrRecord, merged: PrRecord): Promise<void>;
}

export interface MergeCheckOps {
  /** Reads the checks of each merge not decided yet, and raises the event of each one they decide. */
  followMerges(ctx: RefreshCtx): Promise<void>;
}

export interface RequesterOps {
  recordFeedbackRequester(event: WorkflowEvent, ref: PrRef): Promise<void>;
  recordCommentRequester(key: string, event: WorkflowEvent): Promise<void>;
}

export interface DocOps {
  saveDoc(rec: DocRecord): Promise<void>;

  /** Records the document an agent wrote, and raises `doc.linked` the first time it is for a ticket. */
  linkDoc(ctx: RefreshCtx, doc: DocLink): Promise<void>;
  touchDoc(id: string, event: WorkflowEvent): Promise<void>;
}
