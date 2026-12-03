import { definePolicy, type WakeSpec } from "@outstaff/policy";
import { wakes } from "./spec.js";
import { unblocker } from "./unblocker.js";

const apply: WakeSpec = { person: "role:pm", kind: "unblock" };

export const policy = definePolicy({
  id: "decision_given_to_pm",
  summary:
    "A trusted human answered, in a ticket comment, a document comment or a chat message, what blocked tickets wait on: the answer names tickets that are blocked and with a human (or with the PM), not counting the ticket the comment is on, whose own wake has it. The PM is woken once, on the first of them, with the answer and every ticket it settles: the ones it names, the blocked tickets they block, and a blocked parent. The work state raises it once per answer and ticket. Switch it off with `policies.recheck_blocked: false`.",
  on: ["ticket.decision_given"],
  instruction:
    '{{by}} answered what these blocked tickets wait on; the answer is below:\n{{decided}}\nApply it as `process/unblock.md` says under "Applying a human\'s decision": record the decision on each ticket it settles and give each back to whoever does its work. A ticket the answer does not settle stays as it is.',
  decides: `${wakes(apply).decides}, on the first ticket listed, with the list and the answer, when the team has a PM`,
  decide: (event, ctx) => {
    const pm = unblocker(ctx);
    if ("skip" in pm) {
      return [{ type: "drop", reason: `no PM to apply the decision (${pm.skip})` }];
    }

    return Array.isArray(event.data["tickets"]) && event.data["tickets"].length > 0
      ? ctx.wake(apply)
      : [{ type: "drop", reason: "the answer settles no blocked ticket" }];
  },
});
