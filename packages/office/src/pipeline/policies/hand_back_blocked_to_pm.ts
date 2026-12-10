import {
  definePolicy,
  type ActSpec,
  type PolicyContext,
  type Proposal,
  type WakeSpec,
} from "@outstaff/policy";
import { BLOCKED_HAND_BACK } from "./conditions.js";
import { HANDED_IN, withHandedIn } from "./hand-in.js";
import { handedOver, silentAgain, UNLESS_HANDED_OVER } from "./handover.js";
import { acts, wakes } from "./spec.js";
import { unblocker } from "./unblocker.js";

const toPm: ActSpec = {
  as: "actor",
  ops: [{ move: "blocked" }, { assign: "role:pm" }],
  // The policy's instruction is the PM's wake, not a note: the move and assignment show in the ticket's history.
  note: "",
};

const unblock: WakeSpec = { person: "role:pm", kind: "unblock" };

const backToHuman: ActSpec = {
  as: "actor",
  ops: [{ move: "blocked" }, { assign: "requester" }],
  // The human was asked already and has not answered: no note, no message, no PM round to ask them again.
  note: "",
};

/** The ticket's question already waits on its requester, escalated by the PM and not answered: it goes back to them. */
function stillAsked(ctx: PolicyContext): Proposal[] | undefined {
  const open = ctx.state.escalatedTo(ctx.ticket as string);
  return open
    ? ctx.act(
        backToHuman,
        `${open.human} has not answered the question escalated to them at ${open.at}: ${ctx.ticket} goes back to them, with no new message and no PM round`,
      )
    : undefined;
}

export const policy = definePolicy({
  id: "hand_back_blocked_to_pm",
  summary:
    "A hand-back as blocked, or as done on a ticket the agent moved to blocked, on a team with a PM other than the blocked agent, moves the ticket to blocked and gives it to the PM, for the agent, then wakes the PM to unblock it; unless the agent handed the ticket over to someone other than the PM during the work. While a question the PM escalated on the ticket still waits on the requester (no trusted human acted on the ticket or answered it since), the ticket goes back to the requester instead, blocked, with no note, no message and no PM round: the human is not asked again. The work item's other tickets awaiting review (the ones it created that are in review, and the ones whose pull request it opened) go to review and stay with the agent.",
  on: ["agent.handed_back"],
  when: BLOCKED_HAND_BACK,
  instruction:
    "{{actor.id}} handed {{ticket}} back as blocked, and it is assigned to you to unblock. Try everything before involving a human: answer from what you know, find the information, or ask the right teammate with `ost ask`. You start no new work: file no ticket and open no pull request (both are refused in this round); a workaround that needs new work is a proposal for the human. When it is unblocked, comment the answer on the ticket and assign it back to {{actor.id}}. Only if a human is needed, hand back blocked, with what you checked or propose in one line of --message: the office gives the ticket to the requester, {{requester}}, and sends them {{actor.id}}'s question from the ticket, linked, with your line. Do not assign it to them, mention them or repeat the question: {{actor.id}}'s comment already asks them. If all it waits on is a review the human already has (the ticket or its pull request is in review), nothing is blocked: leave it, send no new message, and hand back silent.",
  decides: `${acts(toPm).decides}; then ${wakes(unblock).decides}, when the PM is not the blocked agent, ${UNLESS_HANDED_OVER}; or, while a question the PM escalated on it still waits on the requester, ${acts(backToHuman).decides}; ${HANDED_IN}`,
  decide: (_event, ctx) => {
    const pm = unblocker(ctx);
    if ("skip" in pm) {
      return [
        {
          type: "drop",
          reason: `no PM to unblock it (${pm.skip}): hand_back_blocked gives it to the requester`,
        },
      ];
    }

    const kept = handedOver(ctx, pm.value);
    const why = silentAgain(ctx);
    const proposals =
      kept.length > 0
        ? kept
        : (stillAsked(ctx) ?? [...ctx.act(toPm, why), ...ctx.wake(unblock, why)]);

    return withHandedIn(ctx, proposals);
  },
});
