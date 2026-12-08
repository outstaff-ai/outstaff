import { definePolicy, type WakeSpec } from "@outstaff/policy";
import { STARTABLE_BACKLOG } from "./conditions.js";
import { wakes } from "./spec.js";
import { unblocker } from "./unblocker.js";

const assign: WakeSpec = { person: "role:pm", kind: "reconcile" };

export const policy = definePolicy({
  id: "unblocked_backlog_to_pm",
  summary:
    "A backlog ticket of an approved initiative (its milestone is active, or its parent ticket is out of the backlog) whose last open blocker was closed, and that nobody holds, may start (decision 0032): the PM is woken on it to assign it by role and move it to ready.",
  on: ["ticket.unblocked"],
  when: { all: [STARTABLE_BACKLOG, { assignee_kind: "none" }] },
  instruction:
    "{{blocker}}, which blocked {{ticket}}, is closed, and no other ticket blocks it. {{ticket}} is in the backlog of an initiative a trusted human started, and nobody holds it, so it may start now. Check it (`ost ticket show {{ticket}}`): if it can start, assign it by role (`ost ticket assign {{ticket}} role:<role>`) and move it to ready, saying why on it in one line. If it should still wait, leave it and say nothing. Start no other work.",
  decides: `${wakes(assign).decides}, when the team has a PM`,
  decide: (_event, ctx) => {
    const pm = unblocker(ctx);
    return "skip" in pm
      ? [{ type: "drop", reason: `no PM to start the ticket (${pm.skip})` }]
      : ctx.wake(assign);
  },
});
