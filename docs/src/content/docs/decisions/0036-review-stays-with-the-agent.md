---
title: "0036: A ticket in review stays with the agent who did the work"
description: A done hand-back moves the ticket to review and leaves it assigned to the agent; the human is told in chat, not given the ticket.
sidebar:
  order: 36
---

**Status:** accepted ([issue 713](https://github.com/outstaff-ai/outstaff/issues/713), [issue 691](https://github.com/outstaff-ai/outstaff/issues/691)). Amends [0016](/decisions/0016-event-pipeline/) (and [0011](/decisions/0011-configurable-workflow/) and the hand-back of [0004](/decisions/0004-trust-model/) before it): a hand-back as done no longer assigns the ticket to the requester. Blocked hand-backs are unchanged.

## Context

A hand-back as done moved the ticket to review and assigned it to the requester, the human who asked for the work. The assignment was how a ticket in review said whose turn it was. Two things followed:

- **The ticket kept the wrong owner.** After the human merged, the ticket stayed assigned to them. The tracker, the board and the dashboard showed the human as the one who did the work, and the agent who built it was gone from the ticket.
- **Notification noise.** Each hand-in was an `assigned` notification in the tracker, on top of the chat notice that already tells the human the work is ready for their review ([0025](/decisions/0025-agents-tell-humans-work-landed/)). Tickets bounced between the agent and the human with every round of review.

The chat notice already reaches the human, from the requester on record, whoever the ticket is assigned to.

## Decision

- **Review is a status, not an assignee.** `hand_back_done` moves the ticket to review and leaves it with the agent who did the work (it assigns the agent when the ticket has no assignee). The item's other tickets awaiting review (its sub-tickets in review, the tickets of the pull requests it opened) and a parent whose sub-tickets are all in review or closed go to review the same way, with their agent.
- **The human is told, not given the ticket.** `notify_human_on_handoff` tells the requester (or the human the agent handed the ticket over to) as before. Who reviews comes from the requester, never from the assignee.
- **A hand-over still stands.** A ticket the agent gave to anyone else during the round, the requester included, stays with them, and that human is the one told.
- **Nothing to review, nothing sent.** A hand-back on a ticket whose pull requests all merged, with none open, tells no one: a merge round on a pull request the human merged while it ran has nothing for them. A merge round takes no ticket at its start and its hand-back moves nothing, so the ticket stays in review with the agent until the merge checks close it.
- **What read "with a human" from the assignee reads the status.** A trusted human's comment on a ticket in review records them as the requester, whoever has the ticket. The board sweep lists a ticket in review with no pull request only when nobody has it.
- **Blocked is unchanged.** A blocked hand-back still gives the ticket to the PM, or to the requester when there is no PM: the human owns a decision they must make.

## Consequences

- A ticket in review and a ticket done show the agent who did the work, in the tracker and on the dashboard.
- The human gets one chat notice per hand-in, and no tracker assignment for it.
- A view that listed "assigned to me" to find work to review now needs the review status, or the chat notice.
- Tickets already in review with a human stay so until a round on them starts: the round's start gives them back to the agent ([0020](/decisions/0020-office-marks-work-started/)), and its hand-back keeps them.
- Requesting the human as a reviewer on the code host is not done; the office still requests no reviews there.
