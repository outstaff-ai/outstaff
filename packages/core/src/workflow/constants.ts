export const WORKFLOW_EVENT_TYPES = [
  "pr.opened",
  "pr.ready_for_review",
  "pr.merged",
  "pr.closed",
  "pr.review_submitted",
  "pr.comment",
  "pr.synchronize",
  "pr.conflicted",
  "pr.ci_failed",
  "pr.ci_passed",
  "pr.base_merged",
  "pr.linked",
  "pr.merge_checks_passed",
  "pr.merge_checks_failed",
  "ticket.assigned",
  "ticket.moved",
  "ticket.commented",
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
  "agent.asked",
  "schedule.cron",
] as const;

export const DEFAULT_NEEDS_HUMAN_LABEL = "needs-human";

/** `policies.feedback.from` when a team sets none: a teammate's review wakes the author, as a human's does. */
export const DEFAULT_FEEDBACK_FROM = "humans_and_teammates";

/**
 * How an agent ended its turn on a work item: finished with a result to review, waiting for an answer, unable to
 * continue, or finished silently, with nothing to hand on and the ticket put back as the round found it.
 */
export const HAND_BACK_STATUSES = ["done", "waiting", "blocked", "silent"] as const;

/**
 * Work item kinds whose round may finish silently, with nothing to hand on and the ticket put back as the round found it: answering a
 * question, a chat request, a comment or a mention, an unblock, a finished initiative, a look at the backlog when the team has capacity, a merge, a peer's review or re-review, or work on a pull request
 * that already exists (its feedback, a rebase, failing checks). Any other kind (a ticket to work on, a request filed without a tracker)
 * never does. A `done` hand-back, of any kind, needs a result to review or finished work.
 */
export const SILENT_KINDS: readonly string[] = [
  "chat",
  "question",
  "asked",
  "ticket_comment",
  "doc_feedback",
  "unblock",
  "initiative_done",
  "reconcile",
  "capacity",
  "merge",
  "review",
  "re_review",
  "review_feedback",
  "merged_feedback",
  "rebase",
  "ci_failed",
  "merge_checks_failed",
];

/**
 * Work item kinds in which an agent reviews a teammate's pull request (decision 0030): the first review, and the
 * re-review after the author answered or the pull request moved on. Such a round is read-only, and is not work on the
 * ticket of the pull request.
 */
export const PEER_REVIEW_KINDS: readonly string[] = ["review", "re_review"];
