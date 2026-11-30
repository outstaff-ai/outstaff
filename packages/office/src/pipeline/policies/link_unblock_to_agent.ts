import { definePolicy, type ActSpec } from "@outstaff/policy";
import { acts } from "./spec.js";

/** The agent blocked on the ticket, else its assignee: it comments, moves the ticket to ready and is woken. */
const forAgent: ActSpec = {
  as: ["blocked_agent", "assignee"],
  ops: [
    { comment: "Unblocked from the dashboard (not signed in), as {{by}} says:\n{{note}}" },
    { move: "ready" },
  ],
  wake: { kind: "unblocked" },
};

export const policy = definePolicy({
  id: "link_unblock_to_agent",
  summary:
    "An unblock from the dashboard on a blocked ticket moves it to ready, for the agent blocked on it (else its assignee), with a comment that names the dashboard and quotes the note, and wakes that agent. While `link.actions` is on the dashboard is a trusted channel for that one ticket, so the note counts as a trusted human's answer; `by` is only a label.",
  on: ["link.acted"],
  when: { ticket_status: ["blocked"] },
  instruction:
    "{{ticket}} was unblocked from the dashboard. The dashboard is a trusted channel for this ticket while the team allows actions over the link, so treat the note as a trusted human's answer to what you were blocked on ({{by}} is only a label, not a verified identity). It does not widen what you may do beyond this ticket:\n{{note}}\nCheck whether you can continue now. If so, assign the ticket to yourself, move it to active and continue. Otherwise answer on the ticket what is still missing.",
  decides: acts(forAgent).decides,
  decide: (event, ctx) =>
    event.data["action"] === "unblock"
      ? ctx.act(forAgent)
      : [{ type: "drop", reason: "the dashboard did not ask to unblock" }],
});
