import type { Logger, TeamConfig, Tracker, Vcs } from "@outstaff/core";
import type { NoticePeer, NoticePr, NoticeSeen } from "@outstaff/policy";
import type { Clock } from "#/types.js";
import type { Store } from "#/store/types.js";
import type { WorkState } from "#/workstate/index.js";
import type { ActDesk } from "#/pipeline/act/act.types.js";
import type { Notify } from "#/pipeline/decisions.types.js";

/** One notice the office holds for a human: what one event's policy decided. */
export interface NoticeEntry {
  /** The event that decided it; the same event delivered again adds nothing. */
  event: string;

  /** When the office took it (ISO-8601). */
  at: string;
  need: Notify["need"];
  ticket?: string | undefined;
  prs: NoticePr[];
  text?: string | undefined;

  /** The agent whose question on the ticket the notice links (`Notify.question`). */
  question?: string | undefined;

  /** The chat thread with the human the ticket's work is tied to, which the notice goes to instead of a direct message. */
  thread?: NoticeThread | undefined;

  /** What the notice puts in front of the human, recorded for the ticket when it is sent. */
  seen?: NoticeSeen | undefined;

  /** How the peer review the notice waited for ended. */
  peer?: NoticePeer | undefined;
}

/** A human's due notices: those that go now, and those that wait for the checks of their pull requests. */
export interface ChecksSplit {
  go: NoticeEntry[];
  hold: NoticeEntry[];
}

/** A chat thread a notice is posted in, as a reply. */
export interface NoticeThread {
  channel: string;
  thread: string;
}

/** A human's notices from one agent, waiting to go as one direct message. */
export interface PendingNotices {
  as: string;
  human: string;

  /** When the first and the latest notice came (ISO-8601). */
  first: string;
  last: string;
  entries: NoticeEntry[];
}

/** What the office remembers it sent, so an event delivered again or a late duplicate sends nothing more. */
export interface SentNotice {
  key: string;
  at: string;
}

export interface NoticeBook {
  pending: PendingNotices[];
  sent: SentNotice[];
}

/** A human's notices about one ticket (or one pull request without a ticket), merged. */
export interface NoticeGroup {
  need: Notify["need"];
  ticket?: string | undefined;
  prs: NoticePr[];
  text?: string | undefined;
  question?: string | undefined;
  peer?: NoticePeer | undefined;
}

/** A review thread still open on a pull request, by its first comment. */
export interface OpenThread {
  body: string;
  url?: string | undefined;
}

/** One line of a message: a ticket (or a pull request without one), with its pull requests and what is needed. */
export interface NoticeItem {
  need: Notify["need"];
  ticket?: { key: string; url?: string | undefined; title?: string | undefined } | undefined;
  prs: NoticePr[];
  text?: string | undefined;
  peer?: NoticePeer | undefined;

  /** For a notice that waited for a peer: the review threads still open on its pull requests. */
  threads?: OpenThread[] | undefined;
}

export interface NoticeDeskOptions {
  team: Pick<TeamConfig, "humans" | "people" | "pipeline" | "office" | "repos" | "integrations">;
  store: Pick<
    Store,
    "getSubject" | "upsertSubject" | "listItems" | "listRuns" | "getItem" | "findItemRefs"
  >;

  workState: Pick<WorkState, "inRound" | "ticket" | "prsOfTicket" | "prSubject" | "refreshPrsOf">;

  /**
   * The code host: its merge rules (which checks a review notice waits for; all of them when unset), and the review
   * threads still open on a pull request a peer reviewed.
   */
  vcs?: Partial<Pick<Vcs, "mergeRequirements" | "reviewThreads" | "links">> | undefined;
  acts: Pick<ActDesk, "send">;
  clock: Clock;
  logger: Logger;

  /** The office's own tracker: ticket links, and the escalating agent's comment when a notice has no text. */
  tracker?: Pick<Tracker, "links" | "listComments"> | undefined;
}

/**
 * Holds the notices the pipeline decides and sends each human's as one direct message from the agent, once no new
 * one came for the debounce window and the agent's round on their tickets is over.
 */
export interface NoticeDesk {
  /**
   * `at` is when the event happened: an assignment made in a chat session with the very human it goes to (they asked
   * for it there) tells them nothing new, and is not sent.
   */
  add(notice: Notify, eventId: string, at?: string): Promise<void>;

  /** Sends what is due; the scheduler's tick calls it too, so notices held over a restart go out. Never throws. */
  flush(): Promise<void>;

  /** Cancels the debounce timers; what is still held is sent after the next start. */
  stop(): void;
}

/** The agent's words of an item with the references the office can resolve linked. */
export type NoticeLinker = (text: string, item: Pick<NoticeItem, "prs">) => string;

export interface NoticeLinkerOptions {
  team: Partial<Pick<TeamConfig, "integrations">> & {
    repos?: readonly Pick<TeamConfig["repos"][number], "name" | "url">[] | undefined;
  };

  vcs?: { links?: Pick<Vcs["links"], "pr"> | undefined } | undefined;
  tracker?: Pick<Tracker, "links"> | undefined;
}

/** What a notice with an agent's question says about it. */
export interface QuestionNotice {
  need: string;
  ticket?: string | undefined;
  question?: string | undefined;
  text?: string | undefined;
}

/** What a message told the human: the keys it remembers, and its groups by `groupKey`. */
export interface NoticeTold {
  keys: string[];
  groups: ReadonlySet<string>;
}
