import { definePolicy } from "@outstaff/policy";
import { UNFINISHED } from "./conditions.js";
import { wakes, TICKET_AGENT } from "./spec.js";

export const policy = definePolicy({
  id: "merged_follow_up_to_agent",
  summary:
    "A merge into the default branch whose ticket has more to do after it wakes the ticket's agent once the checks on its merge commit pass: the agent said so in a done hand-back (`ost handback done --after-merge`), and the wake carries the step it said. It wakes the pull request's author, or, for a human's pull request, the agent the ticket is assigned to, else the agent who last worked on it. The ticket stays open (`merged_closes_ticket` leaves it): the agent takes the step, or closes the ticket when nothing is left.",
  on: ["pr.merge_checks_passed"],
  when: { all: [{ ticket_status: UNFINISHED }, { pr_base_default: true }, { after_merge: true }] },
  instruction:
    "Pull request #{{pr.number}} ({{pr.title}}) by {{pr.author}} merged and the checks on its merge commit passed. When you handed it back, you said this comes next on {{ticket}}:\n{{next.step}}\nDo it now, the way the repository asks, for example with the next pull request on the same ticket. {{ticket}} stays open until you finish: if nothing is left to do, move it to done and hand back done.",
  ...wakes({ person: TICKET_AGENT, kind: "merged" }),
});
