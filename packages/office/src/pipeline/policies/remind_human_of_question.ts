import { definePolicy, type PolicyContext } from "@outstaff/policy";

/** Who reminds the human of the blocked agent's question: the team's PM, else that agent. */
function reminder(ctx: PolicyContext, asker: string): string {
  const pm = ctx.person("role:pm");
  return "skip" in pm ? asker : pm.value;
}

export const policy = definePolicy({
  id: "remind_human_of_question",
  summary:
    "A question has waited on a human for `policies.unblock.remind_after` working days (`ticket.question_waiting`, which the work state raises for a ticket blocked and assigned to a human, once per period): the PM (the agent blocked on it on a team without a PM) reminds them in chat, in one short message that links the question (the latest comment of the agent blocked on the ticket) without restating it. A ticket no longer with that human, or with no agent blocked on it, is left alone.",
  on: ["ticket.question_waiting"],
  when: { all: [{ ticket_status: ["blocked"] }, { assignee_kind: "human" }] },
  decides:
    "notify the human the ticket is with in chat, as the team's PM (else the agent blocked on the ticket): a reminder that links the question of the agent blocked on it; on `policies.notify_handoff`",
  decide: (event, ctx) => {
    const ticket = ctx.ticket as string;
    const human = event.data["human"];
    const assignee = ctx.state.assignee(ticket);
    if (typeof human !== "string" || assignee?.id !== human) {
      return [{ type: "drop", reason: `${ticket} no longer waits on ${String(human)}` }];
    }

    const asker = ctx.state.blockedAgent(ticket);
    if (!asker) {
      return [
        { type: "drop", reason: `no agent is blocked on ${ticket}: no question of theirs waits` },
      ];
    }

    return [
      {
        type: "notify",
        as: reminder(ctx, asker),
        human,
        need: "reminder",
        ticket,
        question: asker,
        reason: `${ticket} has waited on ${human} since ${String(event.data["since"])}`,
      },
    ];
  },
});
