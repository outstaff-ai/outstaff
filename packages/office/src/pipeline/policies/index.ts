import { reviewPeers, type TeamConfig } from "@outstaff/core";
import type { Policy } from "@outstaff/policy";
import { policy as answerToBlockedAgent } from "./answer_to_blocked_agent.js";
import { policy as assignedToAssignee } from "./assigned_to_assignee.js";
import { policy as blockedMaybeResolvedToPm } from "./blocked_maybe_resolved_to_pm.js";
import { policy as chatToAddressed } from "./chat_to_addressed.js";
import { policy as ciFailedToAuthor } from "./ci_failed_to_author.js";
import { policy as closedStopsWork } from "./closed_stops_work.js";
import { policy as decisionGivenToPm } from "./decision_given_to_pm.js";
import { policy as escalatedToRequester } from "./escalated_to_requester.js";
import { policy as docCommentToAgent } from "./doc_comment_to_agent.js";
import { policy as docCommentToMentionedAgent } from "./doc_comment_to_mentioned_agent.js";
import { policy as handBackBlocked } from "./hand_back_blocked.js";
import { policy as handBackBlockedToPm } from "./hand_back_blocked_to_pm.js";
import { policy as handBackDone } from "./hand_back_done.js";
import { policy as handBackSilentRestores } from "./hand_back_silent_restores.js";
import { policy as idleCapacityToPm } from "./idle_capacity_to_pm.js";
import { policy as initiativeDoneToPm } from "./initiative_done_to_pm.js";
import { policy as idlePullsNext } from "./idle_pulls_next.js";
import { policy as linkDocOnTicket } from "./link_doc_on_ticket.js";
import { policy as linkReviewComment } from "./link_review_comment.js";
import { policy as linkUnblockToAgent } from "./link_unblock_to_agent.js";
import { policy as linkPrOnTicket } from "./link_pr_on_ticket.js";
import { policy as mergeChecksFailedToAgent } from "./merge_checks_failed_to_agent.js";
import { policy as mergedClosesTicket } from "./merged_closes_ticket.js";
import { policy as mergeReady } from "./merge_ready.js";
import { policy as mergedFeedbackToAuthor } from "./merged_feedback_to_author.js";
import { policy as mergedFollowUpToAgent } from "./merged_follow_up_to_agent.js";
import { policy as movedActiveToAssignee } from "./moved_active_to_assignee.js";
import { policy as movedActiveToLastWorker } from "./moved_active_to_last_worker.js";
import { policy as notifyHumanOnHandoff } from "./notify_human_on_handoff.js";
import { policy as openedToReview } from "./opened_to_review.js";
import { policy as readyToPeer } from "./ready_to_peer.js";
import { policy as reReviewToReviewer } from "./re_review_to_reviewer.js";
import { policy as rebaseToAuthor } from "./rebase_to_author.js";
import { policy as remindHumanOfQuestion } from "./remind_human_of_question.js";
import { policy as reviewToAuthor } from "./review_to_author.js";
import { policy as shippedToHumans } from "./shipped_to_humans.js";
import { policy as staleBoardToPm } from "./stale_board_to_pm.js";
import { policy as startMarksActive } from "./start_marks_active.js";
import { policy as subticketClosedToAgent } from "./subticket_closed_to_agent.js";
import { policy as subticketsClosedCloseParent } from "./subtickets_closed_close_parent.js";
import { policy as subticketsClosedMoveParent } from "./subtickets_closed_move_parent.js";
import { policy as subticketsInReviewMoveParent } from "./subtickets_in_review_move_parent.js";
import { policy as ticketCommentToAgent } from "./ticket_comment_to_agent.js";
import { policy as ticketCommentToBlockedAgent } from "./ticket_comment_to_blocked_agent.js";
import { policy as ticketCommentToLastWorker } from "./ticket_comment_to_last_worker.js";
import { policy as ticketCommentToMentionedAgent } from "./ticket_comment_to_mentioned_agent.js";
import { policy as ticketCommentToWaitingAgent } from "./ticket_comment_to_waiting_agent.js";
import { policy as unblockedToBlockedAgent } from "./unblocked_to_blocked_agent.js";
import { policy as unblockedToReady } from "./unblocked_to_ready.js";
import { policy as unblockedBacklogToPm } from "./unblocked_backlog_to_pm.js";

/** The built-in policies, one module each, in the order the trace lists them. */
export const BUILT_IN_POLICIES: readonly Policy[] = [
  chatToAddressed,
  reviewToAuthor,
  mergedFeedbackToAuthor,
  mergedClosesTicket,
  mergedFollowUpToAgent,
  mergeChecksFailedToAgent,
  rebaseToAuthor,
  ciFailedToAuthor,
  // After the rebase: on a merged base the author first brings the pull request up to date, then decides the merge.
  mergeReady,
  openedToReview,
  linkPrOnTicket,
  readyToPeer,
  reReviewToReviewer,
  assignedToAssignee,
  ticketCommentToAgent,
  ticketCommentToMentionedAgent,
  ticketCommentToBlockedAgent,
  ticketCommentToLastWorker,
  ticketCommentToWaitingAgent,
  answerToBlockedAgent,
  movedActiveToAssignee,
  movedActiveToLastWorker,
  closedStopsWork,
  subticketClosedToAgent,
  subticketsClosedMoveParent,
  subticketsClosedCloseParent,
  subticketsInReviewMoveParent,
  initiativeDoneToPm,
  unblockedToBlockedAgent,
  unblockedToReady,
  unblockedBacklogToPm,
  blockedMaybeResolvedToPm,
  decisionGivenToPm,
  staleBoardToPm,
  docCommentToAgent,
  docCommentToMentionedAgent,
  linkDocOnTicket,
  linkUnblockToAgent,
  linkReviewComment,
  startMarksActive,
  handBackDone,
  handBackSilentRestores,
  handBackBlocked,
  handBackBlockedToPm,
  escalatedToRequester,
  // After the hand-back policies: the message tells the human what they decided.
  notifyHumanOnHandoff,
  shippedToHumans,
  remindHumanOfQuestion,
  idlePullsNext,
  idleCapacityToPm,
];

/** Built-in policies that are on only while a team setting other than a switch asks for them. */
export const POLICY_ON_WHEN: Readonly<
  Record<string, (team: Pick<TeamConfig, "policies">) => boolean>
> = {
  // `policies.review.peers: {}` with no `policies.review.paths` turns peer review off.
  ready_to_peer: (team) =>
    Object.keys(reviewPeers(team)).length > 0 ||
    Object.keys(team.policies?.review.paths ?? {}).length > 0,
};

/**
 * Built-in policies that are on only while a `policies` switch is: the merge wake (`policies.merge.on_approval`), the
 * idle pull (`policies.pull_ready`), the message to a human that work landed on and the reminder of a question that
 * waits on them (`policies.notify_handoff`), and the
 * PM's look at a block that may have cleared or that a human's answer settles (`policies.recheck_blocked`).
 */
export const POLICY_SWITCH_OF: Readonly<Record<string, string>> = {
  merge_ready: "merge.on_approval",
  idle_pulls_next: "pull_ready",
  idle_capacity_to_pm: "backlog.capacity",
  notify_human_on_handoff: "notify_handoff",
  remind_human_of_question: "notify_handoff",
  blocked_maybe_resolved_to_pm: "recheck_blocked",
  decision_given_to_pm: "recheck_blocked",
};
