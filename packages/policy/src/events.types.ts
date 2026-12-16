import type { ActorKind, PrRef } from "@outstaff/core";
import type { MERGE_DERIVED_TYPES, PIPELINE_EVENT_TYPES } from "./events.js";

/** Every event the pipeline decides on: chat, code host, tracker, knowledge base and the office itself. */
export type PipelineEventType = (typeof PIPELINE_EVENT_TYPES)[number];

/** Derived from a merge: the open pull requests of the repository that the merge changed something under. */
export type MergeDerivedType = (typeof MERGE_DERIVED_TYPES)[number];

/** The merged pull request that caused a derived event, so the woken agent knows what changed under it. */
export interface MergeCause {
  pr: PrRef;
  title: string;
  url?: string | undefined;
}

/** Where a chat message was written: the channel and, for a reply, the thread. */
export interface ChatRef {
  channel: string;
  thread?: string | undefined;
}

export interface PipelineSubject {
  ticket?: string;
  pr?: PrRef;
  doc?: string;
  chat?: ChatRef;
}

/**
 * One event, from any source. `data` carries what the event type says: `body`, `mentions` and `state` as intake
 * fills them for the conditions, `addressed` (an agent's handle) for `chat.message`, `cause` (a `MergeCause`) on
 * the merge-derived types, `kind` and `workItem` on `agent.started`, `status`, `kind`, `summary` (what the agent
 * handed back), `afterMerge` (the step it takes once its pull request merges) and `chat` (true when the work came from a chat thread, which gets its result) on `agent.handed_back`, `kind`, `summary`, `message` and `told` (the blocked agent told the requester itself) on `agent.escalated`, `human` and `since` on `ticket.question_waiting`, `blocker` (the ticket that closed, or whose pull request opened), `closedBy` (who closed it, when known) and `stack` (the pull requests open for review to stack on, decision 0044) on
 * `ticket.unblocked`, `status` (`done` or `canceled`) and `closedBy` on `ticket.closed`, `sha`, `base`, `failing`, `timedOut` and `afterMerge` (the step its ticket's agent said it takes once the pull request merges) on `pr.merge_checks_passed` and `pr.merge_checks_failed`, and `echo` (the act's id) on a tracker event that is the echo of an office act.
 */
export interface PipelineEvent {
  /** Unique per event: the office's `<source>:<externalId>`. */
  id: string;
  type: PipelineEventType;

  /** When it happened (ISO-8601). */
  at: string;
  subject: PipelineSubject;
  actor: { kind: ActorKind; id: string };
  data: Record<string, unknown>;
}
