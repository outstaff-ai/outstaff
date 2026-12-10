---
title: "0040: When an initiative finishes, the PM says what it shipped"
description: A finished milestone or parent ticket wakes the PM with the facts the office has, and she writes one summary that goes to the humans in chat and stays in the tracker. Proposing the next initiative is left to the capacity wake.
sidebar:
  order: 40
---

**Status:** accepted ([issue 743](https://github.com/outstaff-ai/outstaff/issues/743), [pull request 745](https://github.com/outstaff-ai/outstaff/pull/745)). Amends [0032](/decisions/0032-pm-keeps-the-team-busy/): the round on a finished milestone no longer proposes the next initiative, and a finished parent ticket wakes the PM too.

## Context

When an initiative finished, nobody was told what it delivered.

- The last open ticket of a milestone closing woke the PM to close the milestone, update the roadmap and propose the next milestone. The humans got no summary of what shipped.
- An initiative can also be a parent ticket with its sub-tickets ([0032](/decisions/0032-pm-keeps-the-team-busy/)). Finishing one woke nobody.
- The next initiative was proposed in two places: there, and in the `capacity` wake. The two could propose the same initiative twice, and only `capacity` follows `policies.backlog.repropose_days`.

The PM could rebuild what happened from the tracker, but the office already knows most of it: the tickets, their merged pull requests, who worked on them, and what the runs cost.

## Decision

### When an initiative is finished

- **A milestone is finished** when its last unfinished ticket closes: every ticket of it the office knows is done or canceled. A ticket in the backlog is still work in it.
- **A parent ticket is finished** when it and all of its sub-tickets are done or canceled, whichever closes last. A parent in a milestone is part of that milestone, which is summarised as a whole, so it is not summarised on its own.
- **The office raises `initiative.finished` once for a set of tickets,** after it judged the `ticket.closed` that finished it. A ticket added to the initiative and closed later raises it again. The event is on the milestone's ticket that closed last, or on the parent.

### The office gives the facts

The event carries what the office knows, so the PM does not rebuild it, and `initiative_done_to_pm` wakes her with it (kind `initiative_done`):

- the tickets done, each with its merged pull requests;
- the tickets canceled. The office does not keep why: the PM reads each one;
- the follow-ups left in the backlog: tickets its work items filed, and tickets its tickets block, outside the initiative;
- who worked on it: everyone with a work item on its tickets;
- its start (the first work item on it) and its end;
- its cost and agent time: the cost of the runs on its tickets, and how long they ran;
- whom to tell: the trusted human who approved it, as far as the office knows. That is the parent's requester, else the humans the PM's last `Proposal:` comment for it mentioned. With neither, it is unknown.

The office keeps finished tickets for a while only, so a long initiative's early tickets may be missing. The instruction says so, and the PM checks the tracker.

### The PM writes one summary

- **For a human reader:** what was delivered, in a few lines; what was cut or deferred, and why; the follow-ups and open risks; links to the pull requests and tickets. She does not repeat every ticket.
- **One `Shipped:` comment, on the ticket the round is on:** the parent, or the milestone's ticket that closed last. The tracker has no comments on a milestone, so the comment goes on its ticket, where the milestone lists it. It mentions the humans the instruction names, and no one when it names none.
- **The office sends it in chat.** `shipped_to_humans` turns the PM's `Shipped:` comment into a direct message from her, through the same notices as a hand-back, with the ticket linked: to the humans it mentions, or to every trusted human the team file lists when it mentions no one.
- **The roadmap links it.** She marks the initiative done in the roadmap, with a link to the comment, and closes a milestone.

### Proposing is the capacity wake's alone

- **This round proposes nothing**: no next milestone, no next initiative, and no new ticket. It is an office-started round, so filing a ticket or opening a pull request is refused.
- **The `capacity` wake proposes the next initiative** when the team has capacity, with its re-proposal rules ([0032](/decisions/0032-pm-keeps-the-team-busy/)).

## Consequences

- Humans hear what each initiative delivered, once, in chat and in the tracker, without asking.
- The PM runs once more per finished initiative, including small parent tickets. The round is short, and she finishes silently when the initiative turns out not to be finished, or was summarised already.
- A milestone's summary lives on one of its tickets, not on the milestone itself.
- When no one is known to have approved an initiative, every trusted human gets its summary.
- A pause between milestones lasts until the team has capacity, or a human asks for the next one, since this round no longer proposes it.
