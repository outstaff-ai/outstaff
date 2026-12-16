import type { Logger, Tracker, TeamConfig, Vcs } from "@outstaff/core";
import type { LessonCheck, Link, SessionUsageReport } from "@outstaff/protocol";
import type { RosterOptions } from "./messaging/index.js";
import type { BlockNotice, Scheduler } from "./scheduler/index.js";
import type { Store, WorkItem } from "./store/types.js";
import type { TraceStore } from "./pipeline/trace.types.js";
import type { WorkState } from "./workstate/index.js";

export interface HandBackResult {
  summary: string;

  /** The agent's message for the human the hand-back goes to, which a notice to them leads with. */
  message?: string | undefined;
  links: Link[];
  status: "done" | "waiting" | "blocked" | "silent" | "interrupted";

  /** For a done hand-back: what there is to review or what finished, as the agent's check found it. */
  toReview?: string[] | undefined;

  /**
   * For a done hand-back on a ticket: the step the agent takes on the ticket once its pull request merges. The
   * hand-back's event carries it, and the work state keeps it on the ticket's pull requests (`PrRecord.afterMerge`).
   */
  afterMerge?: string | undefined;

  /**
   * For a `blocked` (or ticket work's `silent`) hand-back the office took as `silent`: the work in flight the ticket
   * waits on, which is why nothing is blocked. The hand-back's event carries it, so its trace says why.
   */
  waitingOn?: string[] | undefined;

  /**
   * For a `silent` hand-back the office took as `blocked`: the agent handed the ticket back silent before, and nothing
   * from anyone else on it followed. The hand-back's event carries it, so its trace says why.
   */
  silentAgain?: string | undefined;

  /**
   * For a PM's `blocked` hand-back of an `unblock` round, which the office takes as `done`: only a human can unblock
   * the ticket, and the office gives it to them with the blocked agent's question (`agent.escalated`).
   */
  escalated?: boolean | undefined;

  /**
   * Set when the round had something to learn from (a trusted human's or a teammate's feedback, or a review the agent
   * ran): whether `ost handback` refused once because no note changed, and what the agent kept. The journal and the hand-back's event carry it.
   */
  lesson?: LessonCheck | undefined;

  /** What the round used, per runtime session. */
  usage?: SessionUsageReport[] | undefined;
}

export interface WorkSourceOptions {
  scheduler: Scheduler;
  store: Store;
  team: Pick<TeamConfig, "people" | "humans"> & Partial<Pick<TeamConfig, "pipeline" | "policies">>;
  ports?: { tracker?: Tracker; vcs?: Vcs };

  /**
   * The work state, whose pull requests a merge's context names. A `done` hand-back that does not say what it leaves
   * to review (an older agent) is checked against it, and taken as `blocked` when it leaves nothing. A `blocked`
   * hand-back on a ticket whose open work is all in flight (in review, or with an agent) is taken as `silent`, and a
   * second `silent` one on a ticket nobody else acted on since the first as `blocked`.
   */
  workState?: Pick<
    WorkState,
    | "repoPrs"
    | "ticket"
    | "prsOfTicket"
    | "refreshTicket"
    | "subTickets"
    | "lastWorker"
    | "silencedAt"
  >;
  roles?: RosterOptions["roles"];

  /** Where the event pipeline keeps its traces; what each wake's bundle carried is added to them. */
  traces?: Pick<TraceStore, "get" | "record">;

  /** Where a wake whose context could not be built is reported. */
  logger?: Pick<Logger, "warn">;

  /** Called after the agent accepted an item, before it hears back, so the office can react (judge its start). */
  onAccepted?: (item: WorkItem) => Promise<void>;

  /** Called after the item left `active` because of a hand-back, so the office can react (judge it, report it). */
  onHandedBack?: (item: WorkItem, result: HandBackResult) => Promise<void>;

  /** Called after the scheduler blocked an item on its own (repeated failures, loop guard), so the requester hears of it. */
  onBlocked?: (notice: BlockNotice) => void | Promise<void>;

  /** Records what a round used on the item's open run, before the run ends. */
  recordUsage?: (item: WorkItem, usage: SessionUsageReport[]) => Promise<void>;

  /** Called after an item went back to the queue because the agent asked for it. */
  notify?: (person: string) => void;
}
