---
title: "0032: The PM keeps the team busy: it starts work in approved initiatives and asks before a new one"
description: When the team has capacity, the PM moves backlog tickets of initiatives a human already approved to ready on its own, and proposes a new initiative to a trusted human when none has work left. A backlog ticket whose blockers close is no longer forgotten.
sidebar:
  order: 32
---

**Status:** accepted ([issue 686](https://github.com/outstaff-ai/outstaff/issues/686), [pull request 734](https://github.com/outstaff-ai/outstaff/pull/734), [pull request 740](https://github.com/outstaff-ai/outstaff/pull/740), [issue 741](https://github.com/outstaff-ai/outstaff/issues/741)). Builds on [0027](/decisions/0027-stale-blocks-resolve-themselves/) and [0028](/decisions/0028-periodic-board-sweep/), which unblock blocked tickets and sweep the board, both leaving the backlog alone. Amended by [0040](/decisions/0040-pm-summarises-a-finished-initiative/): a finished initiative wakes the PM to say what it shipped, and only the capacity wake proposes the next one. Amended by [0044](/decisions/0044-stack-not-block/): a blocked ticket also starts when its blockers' code is open for review; a backlog ticket still waits for the close. Amended by [0046](/decisions/0046-human-ask-starts-backlog-ticket/): a trusted human's ask for the work on a backlog ticket also starts it.

## Context

The office treats a backlog ticket as planned for later: only a human starts it. Two things follow.

- A ticket can be in the backlog only because it waits on others. When its last blocker closes, nothing looks at it: unblocking moves blocked tickets, not backlog ones, and the board sweep skips the backlog. It sits until a human notices.
- Agents run idle while the backlog holds work. `idle_pulls_next` only takes ready tickets, and no one is asked what should come next.

Not all backlog work is alike, though. A ticket of an initiative a human already started is the next step of approved work. A whole initiative in the backlog is a separate effort that a human has not agreed to yet.

## Decision

### Initiatives and approval

- **An initiative is a tracker initiative (a milestone, `tracker.initiatives`) or a parent ticket with sub-tickets (an epic).** A ticket belongs to an initiative through its milestone or its parent.
- **An initiative is approved** once a trusted human started it: its milestone is `active`, or its parent ticket is out of the backlog. The PM sets these only after a trusted human approved the initiative.
- **A ticket in no initiative is its own initiative.** The rules for starting a new initiative apply to it.

### Inside an approved initiative, the PM acts

- **A backlog ticket of an approved initiative whose blockers are all closed may start.** When its last blocker closes, the office moves it to ready if it is assigned, as it does for a blocked ticket. If it is unassigned, the office wakes the PM to assign it by role and move it.
- **When the team has capacity, the PM pulls the next tickets of approved initiatives into ready** and assigns them by role. It tells a trusted human afterwards, in one message, what it moved and why. It does not ask first.
- **The board sweep flags what was missed:** backlog tickets of approved initiatives whose blockers are all closed.
- **These wakes are the PM's go to start backlog work.** A round on a backlog ticket otherwise only answers or updates it and leaves its status and assignee alone. The PM's wakes above (kinds `capacity` and `reconcile`) land on a backlog ticket by design, so the agent's work prompt leaves that note out for them. They still start no new work, as any round the office started.

### A new initiative needs a trusted human

- **The PM proposes a new initiative when the team has capacity** and no approved initiative has a ticket that can start. It proposes only initiatives that are not fully blocked: at least one of their tickets can start now.
- **The proposal is short and ranked:** the initiative, what it delivers, which tickets would start and for which roles, why now, and the PM's recommendation. It moves nothing until a trusted human answers. On approval it marks the initiative started (its milestone `active`, or its parent ticket ready), and the rules above take over.
- **It does not repeat itself.** An initiative proposed and not answered, or declined, is not proposed again for `policies.backlog.repropose_days` (default 7), unless a human asks.
- **Only the capacity wake proposes.** The PM's round on a finished initiative reports what it shipped and proposes nothing ([0040](/decisions/0040-pm-summarises-a-finished-initiative/)).

### Capacity

- **The team has capacity when an agent goes idle with nothing ready for it.** The office then wakes the PM (kind `capacity`), at most once per idle stretch: not again until some agent has worked since.
- **The periodic board sweep counts too.** When agents are idle at a sweep, the sweep wakes the PM with the same question.

### Filing

- **A ticket that waits on others is filed blocked, with `--blocked-by`, never in the backlog.** The catalog already says so for agents. The PM also fixes tickets it finds in the backlog that only wait on blockers.

## Consequences

- Approved work keeps moving without a human's "go" on each ticket. A human hears what started, not a request to start it.
- A new effort still starts only when a trusted human agrees, and the PM brings it to them instead of waiting to be asked.
- The PM runs more often: once per idle stretch, and with the sweep. Each is one round, limited by the usage limits and the loop guard.
- Teams whose tracker has neither initiatives nor parents get only the per-ticket rules. Every backlog ticket is then its own initiative, which a human approves.
