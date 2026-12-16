import { definePolicy, type ActSpec } from "@outstaff/policy";
import { BLOCKED_ON_AGENT, STARTABLE_BACKLOG } from "./conditions.js";
import { acts } from "./spec.js";

/** The assignee is an agent: it moves the ticket and is woken to work on it. */
const forAssignee: ActSpec = {
  as: "assignee",
  ops: [{ move: "ready" }],
  wake: { kind: "assigned" },
};

/**
 * The blocker was a sibling sub-ticket and the parent is with the same agent, who coordinates its sub-tickets: a wake
 * on the parent for that close is the only one, and the idle pull starts this one when the agent has nothing queued.
 */
const quietly: ActSpec = { as: "assignee", ops: [{ move: "ready" }], note: "" };

/** No agent holds the ticket: the agent who closed the blocker moves it, and wakes no one. */
const forCloser: ActSpec = { as: ["assignee", "closer"], ops: [{ move: "ready" }], note: "" };

export const policy = definePolicy({
  id: "unblocked_to_ready",
  summary:
    "A blocked ticket with no agent blocked on it was only waiting on its blockers. When its last open blocker closes, or every blocker still open has a pull request open for review (not a draft) to stack on (decision 0044), it moves to ready, for the agent it is assigned to, who is then woken, with the pull requests to stack on when there are any; with no agent assigned, a close moves it for the agent who closed the blocker, and a pull request moves nothing. A backlog ticket of an approved initiative (its milestone is active, or its parent ticket is out of the backlog) that an agent holds starts the same way on a close (decision 0032); one of an initiative no human approved stays in the backlog. When the closed blocker is a sub-ticket of the same parent and that parent is with the same agent, the ticket is only moved and no one is woken here: the agent holding the parent coordinates its sub-tickets, and the idle pull starts this one when it has nothing queued.",
  on: ["ticket.unblocked"],
  when: {
    all: [
      {
        any: [
          { ticket_status: ["blocked"] },
          { all: [STARTABLE_BACKLOG, { assignee_kind: "agent" }] },
        ],
      },
      { not: BLOCKED_ON_AGENT },
    ],
  },
  instruction: "{{unblocked}} {{ticket}} is ready: work on it the way the repository asks.",
  decides: `${acts(forAssignee).decides}, unless the closed blocker is a sub-ticket of the same parent and the parent is with that agent (\`parentAgent\`): then only move it; with no agent assigned, act for \`closer\` (none for a pull request to stack on): move the ticket to \`ready\``,
  decide: (event, ctx) => {
    const assignee = ctx.person("assignee");
    if (!("value" in assignee)) {
      return ctx.act(forCloser);
    }

    return event.data["parentAgent"] === assignee.value ? ctx.act(quietly) : ctx.act(forAssignee);
  },
});
