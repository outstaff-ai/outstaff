---
title: "0044: A dependency on code is a stack, not a block"
description: Code an agent needs that is in another ticket's pull request open for review is stacked on, not waited for. The catalog says so once; a blocker's pull request opening for review starts the ticket it blocks, with the pull requests to stack on; and a blocked hand-back that only waits on such pull requests is refused once.
sidebar:
  order: 44
---

**Status:** accepted ([issue 761](https://github.com/outstaff-ai/outstaff/issues/761)). Amends [0032](/decisions/0032-pm-keeps-the-team-busy/): a blocked ticket no longer starts only when its blockers close, as 0032 has it, but also when their code is open for review; a backlog ticket still waits for the close. Amends [0035](/decisions/0035-agent-takes-back-a-ticket-it-blocked/): `ost handback` also checks a `blocked` hand-back, once, for a block that is a stack.

## Context

On the acme team agents waited for code they could have stacked on. The PM kept ACME-184 blocked by ACME-163 while ACME-163's code was in review; sam split ACME-163 and held one part until the other's pull request merged; ACME-230, scoped "after ACME-229 lands", did not start.

The catalog contradicted itself. `references/git.md` and the developer skill said to stack a change that depends on an unmerged one. `process/ticket-lifecycle.md`, which every role reads, said to block a ticket "that cannot start until another ticket's outcome exists (a decision, an interface, a deploy)", and code reads as an interface; the same paragraph called code in an open pull request merge order, to start from the default branch and rebase, which is neither a stack nor a block. The PM's and the architect's breakdowns filed the order of the pieces as `--blocked-by` links, code included.

The office rewarded the block. A `--blocked-by` link woke the agent only when the blocker closed, that is when its pull request merged. Nothing woke it when that pull request opened for review, which is when a stack could start.

## Decision

- **One rule, said once.** `process/ticket-lifecycle.md` ("Rules") says it: when the code a ticket needs is in another ticket's pull request open for review, its agent starts from that branch, opens its pull request against it, says in the description which merges first, and rebases when that one merges (`references/git.md`, "Stacked pull requests"). A block is only for what a branch cannot hold: a decision, an answer, a deploy, access, or code that is in no pull request yet. Another pull request that only touches the same files stays merge order. The planning and split steps, `references/git.md`, `references/team.md`, the role skills, `process/hand-back.md`, `process/unblock.md`, `process/direct-requests.md` and the `ost ticket create`, `ost ticket link` and `ost handback` texts point to it instead of saying their own. A breakdown says which pieces stack on which; a piece that stacks on one with no pull request yet is filed blocked by it. A repository's own branch rules still come first ([0016](/decisions/0016-event-pipeline/)): where its conventions rule stacks out, the agent says so on the ticket and waits for the merge.
- **A blocker's pull request open for review starts the ticket.** When a pull request becomes open for review (first seen open and not a draft, a draft marked ready, reopened, or newly linked to its ticket) and it is the team's (by one of its agents or trusted humans), the work state reads the tickets its ticket blocks. Each one in the blocked status whose open blockers all have such a pull request gets the same `ticket.unblocked` a close raises, with `data.stack`: those pull requests, each with its ticket, number, title, branch and link. It is raised once per ticket, blocker and pull request. A first sight in a rescan counts too: what can stack is a state, not a change.
- **The release path is the same.** `unblocked_to_ready` moves the ticket to ready as its agent and wakes it; `unblocked_to_blocked_agent` wakes the agent blocked on it. The wake opens with `{{unblocked}}`, an instruction variable that says either that the last blocker closed or which pull requests to stack on and how. With no agent assigned, a pull request moves nothing (there is no closer to act as). Parts of one agent's split are left out: when the ticket and its blocker are sub-tickets of one parent held by the ticket's own agent, that agent orders its parts and stacks a part on another's code with no link, so a link between them stands for an outcome a branch cannot hold (`process/ticket-lifecycle.md`, "One pull request per ticket"). Once the ticket is out of blocked, its blockers' close raises nothing more on it; the existing `pr.base_merged` wake has the agent rebase.
- **A block on an open pull request is refused once.** In a round on the agent's own ticket, `ost handback blocked` is refused once when the ticket has no open pull request of its own yet (one that stacked already blocks on something else) and has open blockers that each have a pull request open for review, naming them and pointing to the stack. The agent reads the blockers from the tracker and their pull requests from the office (`pr_list`), as the other `ost handback` checks read what they need; a ticket or a list it cannot read never stops the hand-back. The office's own hand-back checks re-status; this one refuses, because only the agent knows whether its block is the code or something a branch cannot hold.

## Why the blocker's pull request, and the existing event

The issue proposed a wake when the blocker's pull request opens. The work state already reads every pull request and links it to its ticket, and already has the release path for a close; raising the same `ticket.unblocked` from the pull request keeps one path, one set of policies and one trace, and the stack rides in the event, where replays see it. A new event type would have needed copies of those policies.

Only a blocked ticket starts this way. A backlog ticket is planned for later ([0032](/decisions/0032-pm-keeps-the-team-busy/)): it waits for its blockers to close, and the board sweep and the PM's capacity look keep reading closed blockers only.

## Consequences

- A ticket filed blocked by a piece with no pull request yet is woken when that piece's pull request opens for review, not when it merges, and its pull request is open before the first merges.
- A blocker with no pull request, or only a draft, keeps the ticket blocked, as before.
- A ticket blocked on what its blocker's code does once deployed is woken when the pull request opens, and its agent hands back blocked twice (the first is refused): one round, and the PM's `unblock` round that follows any blocked hand-back. Its blockers' close still wakes it.
- The refusal reads the tracker and the office once per blocked hand-back on a ticket with open blockers.
- A dependency recorded only as text ("after ACME-229 lands") still starts nothing; the catalog asks for the link.
