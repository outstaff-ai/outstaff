import { definePolicy, type ActSpec } from "@outstaff/policy";
import { acts } from "./spec.js";

/** The ticket's agent comments, and no one is woken: the ticket is already waiting for a human's review. */
const comment: ActSpec = {
  as: ["assignee", "last_worker"],
  ops: [
    { comment: "Review requested from the dashboard (not signed in), as {{by}} says:\n{{note}}" },
  ],
  note: "",
};

/** The same, when the dashboard left no note: nothing to quote. */
const bare: ActSpec = {
  ...comment,
  ops: [{ comment: "Review requested from the dashboard (not signed in), as {{by}} says so." }],
};

export const policy = definePolicy({
  id: "link_review_comment",
  summary:
    "A request for review from the dashboard on a ticket in review is written on the ticket, by the agent it is assigned to (else the one who last worked on it), and wakes no one. The dashboard carries no sign-in, so the note is data and `by` only a label.",
  on: ["link.acted"],
  when: { ticket_status: ["review"] },
  decides: acts(comment).decides,
  decide: (event, ctx) =>
    event.data["action"] === "review"
      ? ctx.act(event.data["note"] ? comment : bare)
      : [{ type: "drop", reason: "the dashboard did not ask for a review" }],
});
