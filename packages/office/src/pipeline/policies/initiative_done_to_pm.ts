import { definePolicy, type WakeSpec } from "@outstaff/policy";
import { wakes } from "./spec.js";

const report: WakeSpec = { person: "role:pm", kind: "initiative_done" };

export const policy = definePolicy({
  id: "initiative_done_to_pm",
  summary:
    "An initiative finished (decision 0040): the last unfinished ticket of a milestone closed, or a parent ticket in no milestone and all of its sub-tickets are done or canceled, as far as the office knows. The office raises `initiative.finished` once for that set of tickets, on the milestone's last closed ticket or on the parent, with the facts: the tickets done with their merged pull requests, those canceled, the follow-ups filed from its work still in the backlog, who worked on it, when, its cost and agent time, and who approved it. The PM is woken to check it, close a milestone, write what it shipped in one `Shipped:` comment on that ticket and link it from the roadmap. She proposes no next initiative: the `capacity` wake does.",
  on: ["initiative.finished"],
  instruction:
    "Initiative {{initiative}} is finished: everything in it the office knows is done or canceled. {{initiative.check}} If something in it is still open, nothing is finished: finish silently.\nWhat the office knows of it (it keeps finished tickets for a while only: read older ones in the tracker):\nDone, with their merged pull requests:\n{{initiative.done}}\nCanceled (read each one for why):\n{{initiative.canceled}}\nFollow-ups filed from its work, still in the backlog:\n{{initiative.followups}}\nWho worked on it: {{initiative.people}}. When: {{initiative.dates}}. Cost and agent time: {{initiative.usage}}.\nWrite what it shipped as `process/initiative-done.md` says, in one comment on {{ticket}} that starts with `Shipped:`; {{initiative.tell}}. Link that comment from the initiative's entry in the roadmap. Propose no next initiative: that is for the `capacity` round.",
  ...wakes(report),
});
