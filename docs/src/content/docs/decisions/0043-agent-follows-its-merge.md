---
title: "0043: An agent's own merge wakes it when it said work follows the merge"
description: A done hand-back may say the step the agent takes once its pull request merges; the office keeps it on the ticket's pull requests, and when the merge passes its checks it leaves the ticket open and wakes the agent to take that step.
sidebar:
  order: 43
---

**Status:** accepted ([issue 757](https://github.com/outstaff-ai/outstaff/issues/757)). Amends [0023](/decisions/0023-ticket-closes-after-merge-checks/): a merge that passes its checks does not close a ticket whose agent said work follows it.

## Context

A ticket can need a step that only starts once its pull request merges: the first pull request builds a new image, and the second points the runner at it. On the acme team sam handed back the first pull request of ACME-217 with "After you merge, I'll open the pull request that points the runner at the new image". The pull request merged and its merge checks passed. `merged_closes_ticket` moved ACME-217 to done, as 0023 has it, and nothing woke sam: `merged_feedback_to_author` needs a comment. Sam did nothing until the human wrote "this is merged" in chat, and the ticket was closed with work still owed.

## Decision

- **The hand-back says it.** `ost handback done --after-merge "<the step>"` adds the step the agent takes on the ticket once its pull request merges (`afterMerge` in the protocol's `handback`). It goes with `done` only; the verb refuses it with another status. `process/hand-back.md` tells the agent to add it whenever its message or summary promises a step after the merge.
- **The office keeps it with the pull requests.** The `agent.handed_back` event carries `afterMerge`. When the hand-back is `done` and on a ticket, and is not a peer's review, the work state puts the step on each of the ticket's pull requests whose merge has not passed its checks yet: open ones, and merged ones whose merge checks are pending or failed (the agent's own merge in the round). The pull request's record keeps it (`PrRecord.afterMerge`) across refreshes and restarts. A later hand-back with a step replaces it; one with none leaves it, as a round on the pull request (its review, its merge) need not say it again.
- **The merge decides with it.** `pr.merge_checks_passed` carries the pull request's `afterMerge`, or, for a fix that merges in place of a merge of the ticket whose checks failed, the failed merge's: the step follows the merge that passes. Once a merge carried it, the step is gone from the ticket's other pull requests, so a later merge of the ticket closes it unless a new hand-back says another step; the merged one keeps it, which tells the board sweep the agent is taking the step. The condition `after_merge` holds for an event that carries a step, so a team's own policies can use it too. With it:
  - `merged_follow_up_to_agent` wakes the ticket's agent (the author, else the ticket's assigned agent, else its last worker), kind `merged`, with the step quoted in the instruction (`{{next.step}}`), on the pull request. The round starts from the default branch, and its start moves the ticket to active, as for `merge_checks_failed`.
  - `merged_closes_ticket` leaves the ticket open, and its trace says why.
  - Without it, nothing changes: the merge closes the ticket with no run.
- **Another open pull request does not hold the wake back.** The step follows the merge the agent named, so the wake fires even while another pull request of the ticket is open (a team that allows several); the agent hands back silent when its step waits on that one too.
- **The flag comes from the agent, not from its words.** The office never reads the message for "after you merge": a run is paid for only when the agent asked for one.
- **Merging stays where it was.** A human or the agent merges, as before; only what follows the merge changes.

## Why the pull request, not the ticket

The merge is what the step waits on, and `pr.merge_checks_passed` is raised from the pull request's record, so the step rides on it with no other lookup, and the trace and a replay show it in the event. A ticket has one open pull request at a time unless the team allows more, so the ticket's pull requests whose merge has not passed are the ones the step follows. One that already passed keeps nothing: the second pull request the step opens closes the ticket on its own merge, unless its hand-back says a further step.

## Consequences

- A ticket that needs a second pull request after the first merges stays open across the merge, with the agent, and the agent opens the second one with no human message.
- The `merged` round is work in flight: it runs before new work, it reacts to a merged pull request, so a blocked one is not closed as moot while its ticket is open, and the board sweep does not list the ticket as `prs_finished` while the round is queued or running.
- When nothing is left after all, the woken agent closes the ticket itself; the round is not one that finishes silently.
- A step said with a hand-back that was not `done` (taken as blocked or silent by the office) is not kept: the agent says it again when it hands back done.
