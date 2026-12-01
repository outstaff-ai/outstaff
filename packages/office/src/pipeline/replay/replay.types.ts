import type { MergeRequirements, StaticWorkflowData } from "@outstaff/core";
import type { PipelineEvent } from "@outstaff/policy";
import type { ConfiguredPolicy } from "@outstaff/policy";
import type { ReadyTicket, WaitingAgent } from "@outstaff/policy";
import type { PipelineOptions } from "#/pipeline/state.types.js";

/**
 * The world after an event: the office's static state plus the agents' ready tickets and the agents waiting on a
 * human, by ticket and human.
 */
export interface ReplayWorld extends StaticWorkflowData {
  ready?: Record<string, ReadyTicket[]>;
  waiting?: Record<string, Record<string, WaitingAgent[]>>;

  /** Queued and active work items by agent; none when not listed. */
  load?: Record<string, number>;
}

/** A merge step also re-checks every other open pull request of the repository, as the work state does. */
export interface ReplayMerge {
  /** Mergeability of the other pull requests before and after the merge, by number; clean when not listed. */
  before?: Record<number, "clean" | "conflicting">;
  after?: Record<number, "clean" | "conflicting">;

  /** What the code host requires of the default branch, as the vcs port reads it; nothing when not given. */
  requirements?: MergeRequirements;
}

/** One event and the world after it. */
export interface ReplayStep {
  event: PipelineEvent;
  world: ReplayWorld;
  merge?: ReplayMerge;
}

export interface ReplayScenario {
  title: string;
  steps: ReplayStep[];
}

/** What the pipeline runs with. */
export interface ReplaySetup {
  policies: readonly ConfiguredPolicy[];

  /** The team's options, `coalesceMs` among them: how long wakes wait for related ones. */
  pipelineOptions: PipelineOptions;
}

export interface ReplayRow {
  event: PipelineEvent;

  /** Raised by the merge re-check, not by a source. */
  derived: boolean;

  /** What the pipeline decided, for people: the wakes, the tracker changes and the drops. */
  decisions: string[];
}

export interface ReplayResult {
  scenarios: { title: string; rows: ReplayRow[] }[];

  /**
   * Every wake the pipeline decided, folded as the scheduler would; `tookOver` is the kind a wake that gives the agent
   * the ticket to work on won over.
   */
  coalesced: {
    person: string;
    subject: string;
    kind: string;
    tookOver?: string;
    events: string[];
  }[];
}
