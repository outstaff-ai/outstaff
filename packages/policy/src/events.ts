import type { PipelineEventType } from "./events.types.js";

/** Every event the pipeline decides on: chat, code host, tracker, knowledge base and the office itself. */
export const PIPELINE_EVENT_TYPES = [
  "chat.message",
  "pr.opened",
  "pr.ready_for_review",
  "pr.review_submitted",
  "pr.comment",
  "pr.synchronize",
  "pr.merged",
  "pr.closed",
  "pr.conflicted",
  "pr.ci_failed",
  "pr.ci_passed",
  "pr.behind_base",
  "pr.base_merged",
  "pr.linked",
  "pr.merge_checks_passed",
  "pr.merge_checks_failed",
  "ticket.commented",
  "ticket.assigned",
  "ticket.moved",
  "ticket.created",
  "ticket.unblocked",
  "ticket.block_maybe_resolved",
  "ticket.decision_given",
  "ticket.question_waiting",
  "board.stale",
  "ticket.closed",
  "doc.commented",
  "doc.linked",
  "link.acted",
  "agent.started",
  "agent.handed_back",
  "agent.escalated",
  "agent.idle",
  "initiative.finished",
] as const;

/** Derived from a merge: the open pull requests of the repository that the merge changed something under. */
export const MERGE_DERIVED_TYPES = [
  "pr.conflicted",
  "pr.behind_base",
  "pr.base_merged",
] as const satisfies readonly PipelineEventType[];
