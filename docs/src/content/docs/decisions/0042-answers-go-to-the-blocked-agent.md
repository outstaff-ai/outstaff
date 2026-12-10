---
title: "0042: A human's answer goes straight back to the blocked agent"
description: A trusted human's answer on a blocked ticket that waits on them gives the ticket back to the agent blocked on it and wakes it once, with no PM relay; a round queued before the ticket went to the human never takes it back.
sidebar:
  order: 42
---

**Status:** accepted ([issue 746](https://github.com/outstaff-ai/outstaff/issues/746)). Amends [0020](/decisions/0020-office-marks-work-started/): the start of a round queued before its ticket went to a human, blocked, leaves the ticket with the human. Amends [0035](/decisions/0035-agent-takes-back-a-ticket-it-blocked/): a human's answer on a ticket that waits on them gives the ticket back to the blocked agent before its round, which is an `unblocked` round.

## Context

On the acme team the PM held ACME-23 to unblock it for sam and gave it to the human. The human answered on the ticket: "Hey @sam, yes, we need to move the team to the new workspace".

1. **Two agents were woken for one answer.** Sam and the PM had both mentioned the human on the ticket, so both waited on them, and `ticket_comment_to_waiting_agent` woke both. The PM relayed the answer to sam in a comment that restated it, assigned the ticket back to him and moved it to active.
2. **The relay queued a second round.** Her assignment queued an `assigned` round for sam beside the `ticket_comment` round the answer had queued; the coalescing window had closed, and the kinds differ, so they did not fold. Sam ran both.
3. **The second round took the ticket back from the human.** Sam's first round ended blocked, and the ticket went through the PM to the human again. Then the queued `assigned` round started: `start_marks_active` assigned the ticket to sam and moved it to active, taking it from the human, and the round ended blocked once more.

## Decision

- **The answer goes back to the blocked agent.** When a trusted human comments on a blocked ticket assigned to a human, with an agent blocked on it, and the comment mentions that agent or mentions no one (no agent and no human), `answer_to_blocked_agent` assigns the ticket back to the agent, as the agent and with no note, and wakes it with the comment (kind `unblocked`). The ticket stays blocked: whether the answer unblocks the work is the agent's judgement (0035), and it moves the ticket to active when it goes on.
- **Nobody relays it.** For that comment the policy suppresses the blocked agent's `asked` and `ticket_comment` wakes, and the `ticket_comment` wake of every other agent waiting on the human there that the comment does not mention. The PM is woken only when the comment addresses her, or addresses no one and no agent is blocked on the ticket. `process/unblock.md` and the PM role say she never relays or restates the human's answer.
- **One wake per answer.** The mention, the comment's round and the reassignment come from one event, and the policy turns them into one act and one wake. The assignment is made with the agent's own identity, so the tracker's echo of it wakes no one ([0022](/decisions/0022-act-echoes-wake-no-one/)). An `unblocked` wake also wins over a held mention or comment in the coalescing window, so a late duplicate folds in.
- **A queued round never takes a ticket back from a human.** When a round starts on a ticket that is blocked and assigned to a human, and the hand-back that blocked it came after the round was queued (an escalation follows that hand-back), the round does not take the ticket:
  - The start-time check drops the ticket's `assigned` or `ticket_comment` round when no wake reached it since that hand-back. It is canceled, with a journal line that says so.
  - Any other such round runs: one a wake reached since, or one on the ticket's pull request. `agent.started` then carries `escalatedSinceQueued`, and `start_marks_active` neither assigns nor moves the ticket. The round's start record says so too. A silent finish restores nothing, and a blocked hand-back of the ticket, still with that human, is not taken as a hand-over.

## Why drop, and why not always

The blocked hand-back came after everything the stale round carries had reached the agent: the agent judged the work blocked with that in hand, and the ticket now waits on the human, whose answer wakes the agent again with a round of its own. Running the stale round costs a round that can only end blocked again, and before this decision it took the ticket from the human. So the round is dropped. A wake that reached the round after the hand-back is something the agent has not seen yet, and a round on a pull request (failing checks, review feedback, a rebase) is about the pull request, not the question. Dropping those would lose work, so they run, and their start leaves the ticket where it is.

The cut-off is the blocked hand-back, not the escalation itself: the office keeps no record of when the PM gave the ticket to the human, and the hand-back comes first, so a round queued between the two is treated as stale too. Once the office records escalations, their time can replace it without changing the rule.

## Consequences

- A human's answer to a blocked agent costs one round of that agent and no PM round, and the ticket carries no restatement of it.
- An answer that mentions only another human, or only the PM, is not taken as the blocked agent's: the agents waiting on the human are woken as before.
- The ticket is assigned to the agent while still blocked until its round decides; a board that shows "blocked, with the agent" means the agent has the answer.
- A comment that reached a round only before the blocked hand-back is not run again after an escalation; it is on the ticket, and the agent reads it with the human's answer.
- A round queued while the PM holds the ticket, before she escalates it, still takes the ticket when it starts; only a human is protected.
