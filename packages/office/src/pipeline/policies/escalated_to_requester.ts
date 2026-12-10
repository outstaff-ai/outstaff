import { definePolicy, type ActSpec } from "@outstaff/policy";
import { notEscalated } from "./escalation.js";
import { acts } from "./spec.js";

const toRequesterSpec: ActSpec = {
  as: "actor",
  ops: [{ assign: "requester" }],
  // Nothing more is written on the ticket: the blocked agent's comment already asks the human, and the notice links it.
  note: "",
};

const toRequester = acts(toRequesterSpec);

export const policy = definePolicy({
  id: "escalated_to_requester",
  summary:
    "The PM's `unblock` round ended blocked (`ost handback blocked`): only a human can unblock the ticket. The ticket, still blocked, goes to the requester, for the PM, with no comment: the blocked agent's comment already asks them, and `notify_human_on_handoff` sends them that question once. A ticket no longer blocked, no longer with the PM (she gave it on during the round, or it is with a human already), or waiting on another ticket's question (linked as blocked by it) is left alone.",
  on: ["agent.escalated"],
  when: { ticket_status: ["blocked"] },
  decides: `${toRequester.decides}, while the ticket is still with the PM and waits on no other ticket`,
  decide: (_event, ctx) => {
    const skip = notEscalated(ctx);
    if (skip) {
      return [{ type: "drop", reason: skip }];
    }

    return ctx.act(
      toRequesterSpec,
      `${ctx.event.actor.id} cannot unblock ${ctx.ticket}: only a human can`,
    );
  },
});
