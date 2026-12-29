import { definePolicy, type ActSpec } from "@outstaff/policy";
import { COMMENT_ON_BLOCKED, NOT_BACKLOG, NOT_CLOSED } from "./conditions.js";
import { acts } from "./spec.js";

/** The rounds that work on a ticket. A chat session works on none: work a chat attaches runs as a round of these. */
const ROUNDS = [
  "assigned",
  "review_feedback",
  "ticket_comment",
  "rebase",
  "ci_failed",
  "merge_checks_failed",
  "merged",
];

const marks: ActSpec = { as: "actor", ops: [{ assign: "self" }, { move: "active" }] };

export const policy = definePolicy({
  id: "start_marks_active",
  summary:
    "A round of work starting on a ticket assigns the ticket to the agent and moves it to active, for the agent. A round on a ticket in backlog (a comment or a mention on it) leaves its status and assignee alone: backlog is work for later, and only a human starts it, by moving the ticket on or by asking for the work: a round from a chat request starts it, and a human's comment or mention that asks for it has the agent assign the ticket and move it to ready, for its assignee's own round. A comment's round on a blocked ticket leaves it alone too: the agent judges whether the comment unblocks the work, and if so takes the ticket and moves it to active itself. So does a round queued before the ticket went to a human, blocked (an escalation after a blocked hand-back): a queued round never takes a ticket back from a human.",
  on: ["agent.started"],
  when: {
    all: [
      { work_kind: ROUNDS },
      NOT_CLOSED,
      { any: [NOT_BACKLOG, { work_from_chat: true }] },
      { not: COMMENT_ON_BLOCKED },
    ],
  },
  decides: `${acts(marks).decides}; nothing when the round was queued before the ticket went to a human, blocked (\`data.escalatedSinceQueued\`)`,
  decide: (event, ctx) => {
    const since = event.data["escalatedSinceQueued"];
    // `agent.started` is raised for a ticket only, so the event has one.
    return typeof since === "string"
      ? [
          {
            type: "drop",
            reason: `${ctx.ticket!} went to a human, blocked, after this round was queued (its blocked hand-back at ${since}): the start leaves it with them`,
          },
        ]
      : ctx.act(marks);
  },
});
