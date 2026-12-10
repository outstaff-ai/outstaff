import type {
  CanonicalStatus,
  InitiativeRef,
  Logger,
  PrRef,
  PrVerdict,
  RepoRef,
  TeamConfig,
  TicketAssignee,
  Tracker,
  Vcs,
  WorkflowEvent,
  WorkflowState,
} from "@outstaff/core";
import type { EscalatedQuestion, WaitingAgent } from "@outstaff/policy";
import type { Clock } from "#/types.js";
import type { IntakeMeta } from "#/intake/index.js";
import type { MergeChecks } from "./merge-checks.types.js";
import type { Store } from "#/store/index.js";
import type { HeardEvent } from "./silenced.types.js";
import type { AgentReviewRecord } from "./review-rounds.types.js";
import type { BacklogView, InitiativeProposal } from "./backlog.types.js";
import type { CurrentWork } from "./current-work.types.js";

export type { MergeCheck, MergeChecks } from "./merge-checks.types.js";
export type { CurrentWork } from "./current-work.types.js";
export type {
  BacklogView,
  CandidateInitiative,
  InitiativeProposal,
  StartableTicket,
} from "./backlog.types.js";

export type CiState = "none" | "pending" | "success" | "failure";

export interface TicketRecord {
  key: string;
  title: string;
  url?: string;
  status?: CanonicalStatus;

  /** When it entered its status (ISO-8601), from the tracker's move or last update, and the status it had before. */
  statusSince?: string;
  previousStatus?: CanonicalStatus;

  /** The tracker's priority, when its adapter has one: 1 is the most urgent. */
  priority?: number;
  assignee?: TicketAssignee;
  labels: string[];

  /** The human waiting on the work: the latest trusted human to assign the ticket or send it back with feedback. */
  requester?: string;

  /** When the requester was recorded; a later human assignment or send-back replaces it. */
  requesterAt?: string;

  /** The ticket this one is a sub-ticket of, as the tracker last said. */
  parent?: string;

  /** The initiative (milestone) it is in, as the tracker last said. */
  initiative?: InitiativeRef;

  /** The tickets this one blocks, as the tracker last said. */
  blocks?: string[];

  /** The tickets that block this one, with their status as the tracker last said. */
  blockedBy?: { key: string; status?: CanonicalStatus }[];

  /** When the tracker last changed the ticket, as it says (a comment counts, on trackers that count it). */
  changedAt?: string;

  /** When the tracker answered that the ticket does not exist. It is not refreshed again unless an event names it. */
  goneAt?: string;
  updatedAt: string;
}

/** A ready ticket assigned to an agent, with when it entered ready. */
export interface ReadyTicket {
  key: string;
  title?: string | undefined;

  /** When the ticket entered ready (ISO-8601). */
  readyAt: string;

  /** The tracker's priority, when it has one: 1 is the most urgent. */
  priority?: number | undefined;

  /**
   * When the agent last handed it back silent (or the parent an idle pull would wake it on), with no event on it from
   * anyone else since (ISO-8601).
   */
  silencedAt?: string | undefined;
}

/** A knowledge document an agent wrote for a ticket (or in a chat request), kept so comments on it reach the agent. */
/** A document an agent recorded: `author` is that agent, `ticket` the ticket it is for, when any. */
export interface DocLink {
  id: string;
  title: string;
  url: string;
  author: string;
  ticket?: string | undefined;
}

export interface DocRecord {
  id: string;
  title: string;
  url: string;

  /** Handle of the agent who wrote it. */
  author: string;

  /** The ticket the work item that wrote it was about, if any. */
  ticket?: string;

  /** When the document was linked or last commented on; the most recently active are read first. */
  touchedAt: string;
}

export interface PrRecord {
  ref: PrRef;
  title: string;
  url?: string;
  headRef: string;
  headSha: string;
  baseRef: string;

  /** The base commit the code host compares the pull request against, when it reports one. */
  baseSha?: string;
  draft: boolean;
  state: "open" | "closed" | "merged";
  mergeable: "clean" | "conflicting" | "unknown";
  author: { login: string; kind: "human" | "agent" | "bot"; person?: string };
  checks: { name: string; status: "pending" | "success" | "failure" | "neutral" }[];
  ci: CiState;
  unresolvedThreads: number;

  /** State of the latest submitted review, for example "approved" or "changes_requested". */
  review?: string;

  /** Latest decisive review of each reviewer the office trusts (not of untrusted people). */
  verdicts?: PrVerdict[];

  /** The review rounds of each of the team's agents that reviewed it (decision 0030). */
  agentReviews?: AgentReviewRecord[];
  ticket?: string;

  /** The paths it changes as of `headSha`, for an agent's pull request while `policies.review.paths` names any. */
  files?: string[];

  /** Subject ref of the open pull request this one is stacked on. */
  stackedOn?: string;

  /** For a pull request merged into the default branch: the checks on its merge commit. */
  mergeChecks?: MergeChecks;

  /**
   * When the code host answered that the pull request is not there or not ours to read (not found or forbidden). It is
   * not refreshed again until an event names it or the host lists it again.
   */
  goneAt?: string;
  updatedAt: string;
}

export interface WorkstateMeta extends Omit<IntakeMeta, "source"> {
  source: IntakeMeta["source"] | "workstate";
}

export type WorkstateHandler = (event: WorkflowEvent, meta: WorkstateMeta) => void | Promise<void>;

export interface WorkstateOptions {
  store: Store;
  ports: { vcs: Vcs; tracker?: Tracker };
  team: TeamConfig;
  clock: Clock;
  logger: Logger;

  /** How often `start()` rescans open pull requests for CI and mergeability changes. Default 60 seconds. */
  refreshIntervalMs?: number;

  /** How often `start()` reads the checks of merges not decided yet. Default `office.poll_interval_seconds`. */
  followIntervalMs?: number;

  /** How long finished tickets and closed pull requests stay in the state. Default 14 days. */
  retentionMs?: number;
}

export interface WorkState extends WorkflowState {
  /** Idempotent; register as an intake handler. */
  apply(event: WorkflowEvent, meta: IntakeMeta | WorkstateMeta): Promise<void>;

  /**
   * Receives the synthetic events the work state derives: `pr.conflicted`, `pr.ci_failed`, `pr.ci_passed`,
   * `pr.base_merged`, `pr.linked`, `pr.ready_for_review` (a draft marked ready), `pr.synchronize` (a new head commit), `pr.merge_checks_passed`, `pr.merge_checks_failed`, `ticket.closed` and
   * `ticket.unblocked`.
   */
  onEvent(handler: WorkstateHandler): void;

  /** Re-reads every open pull request and live ticket through the ports; losing the store only costs this. */
  rescan(): Promise<void>;

  /**
   * Takes in the open pull requests the state has not heard of yet, for example one opened a moment ago whose event
   * has not arrived. Raises no events: the ones that do arrive still do their work.
   */
  catchUp(): Promise<void>;

  /** Re-reads who last worked on each ticket from the work item history. */
  refreshWorkers(): Promise<void>;

  /**
   * Re-reads one ticket from the tracker, for a ticket an agent may have changed since the last poll. `by` is who
   * changed it, when known: if the ticket turns out closed now, the tickets it unblocked name them.
   */
  refreshTicket(key: string, by?: WorkflowEvent["actor"]): Promise<void>;

  /** Re-reads the ticket's open pull requests from the code host, for heads an agent may have pushed since the last poll. */
  refreshPrsOf(key: string): Promise<void>;
  currentWork(person: string): CurrentWork;

  /**
   * The tickets the agent could start next: assigned to it, in the ready status, and not worked on by it since they
   * entered ready (no item of its on the ticket is queued, running, waiting or blocked, and none started after). As of
   * the last `refreshWorkers`.
   */
  readyTickets(person: string): ReadyTicket[];

  /**
   * When the person last handed the ticket back silent, while nothing from anyone else on it, its pull requests or
   * its sub-tickets followed (`silencedAt` of a ready ticket).
   */
  silencedAt(ticket: string, person: string): string | undefined;

  /**
   * The agents waiting on the human (as tracker events name them) on the ticket when the human commented at `at`:
   * each mentioned them there before it, after their last comment there. Oldest comment first.
   */
  waitingOn(ticket: string, human: string, at: string): WaitingAgent[];

  /** The ticket's question the PM escalated to a human, while it is open (`createEscalated`). */
  escalatedTo(ticket: string): EscalatedQuestion | undefined;

  /**
   * When the work that blocked a blocked ticket ended (`blockedAgent`'s hand-back), in the office's time, leaving out the
   * rounds still under way; undefined for a ticket that is not blocked or that no agent's work blocked.
   */
  blockedAt(ticket: string): string | undefined;

  /** Takes in an event the office judged: see `silencedAt`, `waitingOn` and `escalatedTo`. */
  heard(event: HeardEvent): Promise<void>;

  /**
   * Reads the checks on the merge commit of each merge not decided yet, and raises `pr.merge_checks_passed` or
   * `pr.merge_checks_failed` once for each merge they decide.
   */
  followMerges(): Promise<void>;

  /**
   * Rescans on the clock every `refreshIntervalMs`, because CI results arrive without an event, and follows merges
   * every `followIntervalMs`.
   */
  start(): Promise<void>;
  stop(): Promise<void>;

  /** Subject ref of a pull request in the store (also what work items use as `subject.ref`). */
  prSubject(pr: PrRef): string;

  /** The pull requests with this number, in any state, from every repository; never a gone one. */
  pullRequests(number: number): PrRecord[];

  /** The pull requests of a repository the state keeps, in any state: open ones, and recently finished ones; never a gone one. */
  repoPrs(repo: RepoRef): PrRecord[];

  /** The pull requests linked to the ticket, in any state; never a gone one. */
  prsOfTicket(ticket: string): PrRecord[];

  /** The ticket a pull request about to be opened would link to, by the rule that links the ones that exist. */
  ticketForDraft(draft: {
    headRef: string;
    title: string;
    body?: string;
  }): Promise<string | undefined>;
  ticket(key: string): TicketRecord | undefined;

  /**
   * Records that an agent wrote a document, for a ticket or not. Idempotent; the first author stays. A ticket the
   * document is for now, and was not before, raises `doc.linked`.
   */
  linkDoc(doc: DocLink): Promise<void>;
  doc(id: string): DocRecord | undefined;

  /** The documents whose comments are worth reading: those of tickets not finished, and recent ones without. Most recently active first. */
  openDocs(limit: number): DocRecord[];

  /** The backlog tickets nothing blocks: those of approved initiatives, and the initiatives a human could start next. */
  backlog(): BacklogView;

  /** The initiatives the PM proposed (`Proposal:` comments of hers), oldest first. */
  proposals(): Promise<InitiativeProposal[]>;
}
