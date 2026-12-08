import type { Chat, ChatMessage, Logger, TeamConfig, Tracker } from "@outstaff/core";
import type {
  Attached,
  ChatOrigin,
  Filed,
  Link,
  QueuedReport,
  WorkSummary,
} from "@outstaff/protocol";
import type { Offer } from "#/office-client/index.js";
import type { ChatReportKind, OfficeClient } from "#/verbs/office.types.js";
import type { Attachment, ProfilePublisher } from "./types.js";

/** What the relay uses of the office connection. */
export type ChatOffice = Pick<
  OfficeClient,
  "chatMessage" | "chatCursors" | "chatReport" | "reportPosted" | "currentWork" | "work"
>;

/** What a chat session filed, for the first reply: a new ticket, a request, or the existing work it joined. */
export interface FiledWhat {
  key?: string;
  title: string;
  attached?: Attached["attached"];

  /** The agent's own line for the reply (`--say`), checked by the verb; the template is used without one. */
  say?: string;
}

/** One filing of a chat session: what it filed, and the office's answer. */
export interface Filing {
  what: FiledWhat;
  filed: Filed;
}

export interface ChatRelayOptions {
  chat: Chat;
  office: ChatOffice;
  team: TeamConfig;
  person: string;
  tracker?: Pick<Tracker, "links">;
  log?: Logger;

  /** Publishes the agent's chat profile while the relay listens. */
  profile?: Pick<ProfilePublisher, "start" | "stop">;

  /** Messages of the conversation a new chat session starts with. Default 10. */
  historyLimit?: number;

  /** The clock the context reads to say how long ago each message was. Default: the system clock. */
  now?: () => Date;
}

export interface ChatRelay {
  /** Starts listening on the agent's own chat identity. */
  start(): Promise<void>;
  stop(): Promise<void>;

  /**
   * Downloads the files the requester shared in the message that started the item into `dir`. Files that are not
   * images or text, or are over the size cap, or fail to download, are listed without a copy. Never throws.
   */
  attachments(offer: Offer, dir: string): Promise<Attachment[]>;

  /** What a new chat session starts with: the recent conversation and the person's current work. */
  context(offer: Offer): Promise<string | undefined>;

  /**
   * First reply in the thread, once the chat session ends having filed requests as work: one reply for all of them,
   * saying what tracks each, and when the person is busy where the work went: next, after the running work, with the
   * queued work it is ahead of and the offer to move it.
   * Posted once per session round.
   */
  acknowledge(offer: Offer, filings: Filing[]): Promise<void>;

  /**
   * Tells the requester how an item ended, as the agent: a chat item in the thread it came from, and a blocked
   * item the office has the agent report (the team routes blocked work to the agent) in the requester's direct
   * message when it did not come from chat. Nothing is posted for anything else, or one already reported.
   */
  report(
    offer: Offer,
    kind: Exclude<ChatReportKind, "ack">,
    text: string,
    links?: Link[],
  ): Promise<void>;

  /**
   * Posts the reports the agent was offline for, as itself: the office queued them and handed them over when the
   * agent connected. Never throws.
   */
  postQueued(reports: QueuedReport[]): Promise<void>;
}

/** What reading a chat item's context needs from the relay. */
export interface ChatContextDeps {
  chat: Chat;
  office: ChatOffice;
  log: Logger;
  historyLimit: number;
  now: () => Date;

  /** The agent's work by what happens next (now, up next, waiting, blocked): one line per piece of work. */
  describe(work: WorkSummary[]): string[];
}

/** What catching up on chat needs from the relay. */
export interface CatchUpDeps {
  chat: Pick<Chat, "missedSince">;
  office: Pick<ChatOffice, "chatCursors">;

  /** How far back to pick up messages; 0 turns catching up off. */
  hours: number;
  log: Logger;
  now: () => Date;

  /** Takes a message in the way a live one is. */
  take(m: ChatMessage): Promise<void>;
  post(channel: string, thread: string | undefined, text: string): Promise<void>;
}

/** The threads a report belongs to, and the requester to message directly when there are none. */
export interface ReportDestination {
  direct?: string;
  threads: Pick<ChatOrigin, "channel" | "thread" | "direct" | "participant" | "requester">[];
}

/** One place a report is posted, and how the requester is tagged there. */
export interface ReportTarget {
  channel: string;
  thread?: string;
  mention: string;
}

/** The conversation of a chat item, apart: what is answered, the thread it is in, and the rest of the conversation. */
export interface ChatSections {
  /** The message being answered: the requester's latest. */
  answered?: ChatMessage;

  /**
   * For a reply in a thread: the thread's other messages, oldest first, starting with the one that started it. For a
   * message that started a thread: the replies to it.
   */
  thread: ChatMessage[];

  /** The answered message started the thread, so `thread` holds only its replies. */
  started: boolean;

  /** Messages of the thread left out between its first message and the latest ones. */
  omitted: number;

  /** The conversation's messages outside the thread, before the answered one, oldest first. */
  outside: ChatMessage[];
}
