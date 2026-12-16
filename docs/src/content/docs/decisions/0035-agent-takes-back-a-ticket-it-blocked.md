---
title: "0035: The agent takes back a ticket it blocked when the answer unblocks it"
description: A comment on a ticket the agent handed back as blocked no longer makes it active at the round's start; the agent takes it when the work goes on, and its hand-back is refused once while the ticket is still blocked or with a human.
sidebar:
  order: 35
---

**Status:** accepted ([issue 709](https://github.com/outstaff-ai/outstaff/issues/709), [pull request 710](https://github.com/outstaff-ai/outstaff/pull/710)). Amends [0020](/decisions/0020-office-marks-work-started/): its consequence that a blocked ticket a human sends back is made active when the agent picks it up no longer holds for a comment on the ticket. Amended by [0042](/decisions/0042-answers-go-to-the-blocked-agent/): a human's answer on a ticket that waits on them gives the ticket back to the blocked agent, still blocked, with an `unblocked` round. Amended by [0044](/decisions/0044-stack-not-block/): `ost handback blocked` is refused once when the ticket only waits on its blockers' pull requests open for review.

## Context

Under [0020](/decisions/0020-office-marks-work-started/) a `ticket_comment` round on a blocked ticket started like any other: the office assigned the ticket to the agent and moved it to active. Whether the comment unblocks the work is a judgement, not bookkeeping, and only the agent can make it. When the agent found nothing to hand on and finished silently, the office put the ticket back as the round found it, blocked with the human, whatever the agent had done. An agent that carried on in sub-tickets and finished silently left its ticket blocked in the human's queue, and nothing looked at it again. The wake's instruction to take the ticket back and move it to active changed nothing, since the start had already done both.

## Decision

- **The start leaves it alone.** `start_marks_active` does not act on a `ticket_comment` round on a blocked ticket. The ticket stays blocked, with the human or the PM, until the agent takes it.
- **The agent takes it.** When the answer lets the work go on, the agent assigns the ticket to itself and moves it to active before it continues, also when the work goes on in sub-tickets: the ticket is then their active parent. Otherwise it answers what is still missing and hands back blocked.
- **`ost handback` checks it.** In a round that resumes a ticket the agent blocked (a `ticket_comment` round on a ticket blocked when offered and not held by the agent, or an `unblocked` round), `done` or `silent` is refused once while the ticket is still blocked, or held by a human outside review, as the notes check refuses once. A ticket the agent blocked again in the round, a blocked hand-back and a ticket the tracker cannot read are not checked.
- **Nothing to restore.** A silent finish of such a round puts nothing back: what the agent did stays. A ticket it did not take stays blocked with whom it was, and a blocked hand-back of it is not taken as a hand-over to that person, so it still goes to the PM.

## Consequences

- A ticket whose work went on after a human's answer ends active and the agent's, never blocked in the human's queue.
- A comment that asks nothing on a blocked ticket costs one refusal and leaves the ticket as it was.
- Rounds of other kinds on a blocked ticket, such as an `assigned` round after the PM gives it back, still start as [0020](/decisions/0020-office-marks-work-started/) says.
- A round that ends without `ost handback` is not checked.
