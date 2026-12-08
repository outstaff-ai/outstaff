---
title: "0039: Work in flight runs before new work"
description: An agent's queue goes by what the work is, not only by who caused it, so reviews and rounds on open pull requests run before new tickets.
sidebar:
  order: 39
---

**Status:** accepted ([issue 736](https://github.com/outstaff-ai/outstaff/issues/736)). Amends [0003](/decisions/0003-office-schedules-work/): agent-triggered work no longer runs ahead of the office's automatic work as a class. Work in flight runs ahead of new work, whichever of the two queued it.

## Context

Under [0003](/decisions/0003-office-schedules-work/) an agent's queue was ordered by who caused each item: human chat, then other human work, then agent-triggered work, then automation, then scheduled work. What the work was played no part.

Reviews, re-reviews and the author's rounds on its own pull requests (failing checks, review feedback, conflicts) are mostly queued by automation. They sat behind new tickets a teammate or the PM had assigned. An architect with several tickets queued left a developer's re-review waiting behind all of them, and the developer's ticket stalled for hours over a review that takes minutes.

The natural rhythm is the other way round. An agent opens a pull request for its ticket and waits for CI and review. In between, it reviews its teammates' pull requests and fixes what came back on its own, before it starts anything new.

## Decision

- **Five groups, most urgent first:**
  1. chat with a human;
  2. other human actions (a comment, an assignment, a mention, a review);
  3. **work in flight**: peer work a teammate's started work waits on (`review`, `re_review`, an answer to their `question`, the PM's `unblock` round on their blocked ticket), the agent's rounds on its own pull requests (`ci_failed`, `review_feedback`, `rebase`, `merge`, `merge_checks_failed`, `merged_feedback`), the notice that a ticket it was working on was closed (`ticket_closed`), and a follow-up round that finishes an item already run;
  4. **new work**: every other kind, such as `assigned`, `unblocked`, an idle pull of the next ticket, `asked` and `ticket_comment`, `doc_feedback`, `milestone`, `reconcile`;
  5. schedules.
- **A human's item goes by who caused it.** Whatever its kind, it is in the first two groups, so a human can always redirect an agent. An agent's or the office's item goes by its kind, into work in flight or new work.
- **Oldest first within a group, whoever queued it.** An agent's review and the office's are the same group.
- **A round is never interrupted.** The order decides what starts next, at round boundaries.
- **A human's reorder still wins.** A moved item takes the group of its new neighbours, as before, and later work queues behind it.
- **A wake folded into a held item of a later group raises it.** The run is that wake's work too.

## Consequences

- An agent that opened a pull request and waits for CI and review reviews its teammates' pull requests and fixes its own before it starts its next ticket.
- An agent's assignment no longer runs ahead of the office's idle pull as a class: both are new work, oldest first. The idle pull only runs with nothing queued anyway.
- Items queued before the change keep their stored priority and drain in that order: an old agent-triggered item sits between work in flight and new work, an old automation item with new work.
- A kind a custom policy adds is new work unless it is added to the work in flight kinds.
