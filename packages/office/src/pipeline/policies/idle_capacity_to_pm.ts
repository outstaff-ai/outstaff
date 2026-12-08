import { definePolicy, type WakeSpec } from "@outstaff/policy";
import { wakes } from "./spec.js";

const look: WakeSpec = { person: "role:pm", kind: "capacity" };

export const policy = definePolicy({
  id: "idle_capacity_to_pm",
  summary:
    "The team has capacity (decision 0032): an agent that worked went idle with nothing ready for it, or the board sweep found agents idle, and the backlog has a ticket that can start. The office raises this `agent.idle` (kind `capacity`) at most once per idle stretch, not again until an agent has worked since, and only while `policies.backlog.capacity` is on. The PM is woken once, on the first ticket listed, to move the backlog tickets of approved initiatives (milestone active, or parent ticket out of the backlog) to ready and tell a trusted human afterwards, or, with none, to propose the next initiative to a trusted human. An initiative proposed within `policies.backlog.repropose_days` and not approved is left out of the list.",
  on: ["agent.idle"],
  when: { work_kind: ["capacity"] },
  instruction:
    "The team has capacity: {{actor.id}} is idle and nothing is ready for it. Look at the backlog as `process/capacity.md` says.\nBacklog tickets of approved initiatives that may start now:\n{{startable}}\nInitiatives no human approved yet that are not fully blocked (their tickets that may start):\n{{candidates}}\nWhat you proposed lately (do not propose these again unless a human asks):\n{{proposed}}\nWhen some may start, assign each by role and move it to ready, then tell a trusted human in one comment what started and why. With none, propose the next initiative to a trusted human in one `Proposal:` comment, and move nothing.",
  ...wakes(look),
});
