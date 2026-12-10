import { PEER_REVIEW_KINDS, type CanonicalStatus } from "@outstaff/core";
import type { PipelineCondition } from "@outstaff/policy";

/** Statuses of work that is not finished. */
export const UNFINISHED: CanonicalStatus[] = ["backlog", "ready", "active", "review", "blocked"];

export const HUMAN: PipelineCondition = { actor_kind: "human" };
export const NOT_CLOSED: PipelineCondition = { not: { ticket_status: ["done", "canceled"] } };

/** Not a ticket in a backlog status: planned for later, so nothing starts it until a human moves it on. */
export const NOT_BACKLOG: PipelineCondition = { not: { ticket_status: ["backlog"] } };

/**
 * A backlog ticket of an approved initiative (decision 0032): its milestone is active, or its parent ticket is out of
 * the backlog. A human started that initiative, so its tickets may start once nothing blocks them.
 */
export const STARTABLE_BACKLOG: PipelineCondition = {
  all: [{ ticket_status: ["backlog"] }, { initiative_approved: true }],
};

/**
 * A human's comment, or one on an open ticket. A human's mention is an explicit request, so it wakes the agent on a
 * closed ticket too; an agent's does not, so agents do not wake each other on finished work.
 */
export const BY_HUMAN_OR_OPEN: PipelineCondition = { any: [HUMAN, NOT_CLOSED] };

/**
 * Not a ticket in the blocked status because a ticket that blocks it is still open, which waits for that ticket, not
 * for work. When it fails, the trace names the open blockers.
 */
export const NOT_WAITING_ON_BLOCKERS: PipelineCondition = {
  any: [{ not: { ticket_status: ["blocked"] } }, { open_blockers: false }],
};

/**
 * A comment's round on a blocked ticket. Its start leaves the ticket where it is, with whom it is: the agent reads
 * the comment, and only it knows whether that unblocks the work. If so, it takes the ticket itself.
 */
export const COMMENT_ON_BLOCKED: PipelineCondition = {
  all: [{ work_kind: ["ticket_comment"] }, { ticket_status: ["blocked"] }],
};

/** The ticket as a round's start found it (`data.before` of a hand-back). */
type Found = { status?: unknown; escalated?: unknown } | null | undefined;

/**
 * Whether the start of a round of this kind, on a ticket as it found it, left the ticket alone: a comment's round on a
 * blocked ticket, or a round queued before the ticket went to a human, blocked (`escalated`, decision 0042).
 */
export const startLeftAlone = (kind: unknown, found: Found): boolean =>
  found?.escalated === true || (kind === "ticket_comment" && found?.status === "blocked");

/**
 * Whether a round of this kind, on a ticket as it found it, has nothing of its start to undo: one whose start left the
 * ticket alone, or an `unblocked` round, which no start acts on. The agent takes the ticket itself when the work goes
 * on, so a silent finish keeps what it did.
 */
export const resumedLeftAlone = (kind: unknown, found: Found): boolean =>
  startLeftAlone(kind, found) || kind === "unblocked";

/** A blocked ticket an agent is blocked on: a comment on it goes to that agent. */
export const BLOCKED_ON_AGENT: PipelineCondition = { blocked_agent: true };

/**
 * Not a peer's review or re-review round: its pull request, and the ticket of it, are the author's, so the reviewer's
 * hand-back changes nothing on the ticket and tells no human.
 */
export const NOT_PEER_REVIEW: PipelineCondition = { not: { work_kind: [...PEER_REVIEW_KINDS] } };

/**
 * A hand-back as blocked, or as done on a ticket the agent moved to blocked, on a ticket still open; not of a peer's
 * review round.
 */
export const BLOCKED_HAND_BACK: PipelineCondition = {
  all: [
    NOT_PEER_REVIEW,
    {
      any: [
        { hand_back_status: ["blocked"] },
        { all: [{ hand_back_status: ["done"] }, { ticket_status: ["blocked"] }] },
      ],
    },
    NOT_CLOSED,
  ],
};

/**
 * A review or comment on an agent's pull request by a trusted human, or a teammate agent unless
 * `policies.feedback.from` is humans, and not by its author: replying in its own threads does not wake it again.
 * Untrusted actors never get here (the pipeline drops their events before any policy), and neither the office's
 * automation nor a host's bot gives feedback. A bare approval is a sign-off, not feedback.
 */
export const feedbackOn = (state: { pr_open: true } | { pr_merged: true }): PipelineCondition => ({
  all: [
    { feedback_actor: true },
    { not: { actor_is: "author" } },
    { pr_author_kind: "agent" },
    state,
    { not: { all: [{ review_state: ["approved"] }, { has_body: false }] } },
  ],
});

export const AGENT_PR_OPEN: PipelineCondition = {
  all: [{ pr_author_kind: "agent" }, { pr_open: true }, { not: { ticket_status: ["canceled"] } }],
};
