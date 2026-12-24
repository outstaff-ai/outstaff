---
title: "0046: A trusted human's ask on a backlog ticket starts it"
description: A trusted human's comment or mention on a backlog ticket that asks for the work is their go-ahead. The agent assigns the ticket as they asked and moves it to ready, and the assignee starts the work in its own round. A teammate's round on a backlog ticket still only answers.
sidebar:
  order: 46
---

**Status:** accepted ([issue 773](https://github.com/outstaff-ai/outstaff/issues/773)). Amends [0032](/decisions/0032-pm-keeps-the-team-busy/): besides the PM's wakes to start backlog work, a trusted human's ask on the ticket also starts it.

## Context

The office treats a backlog ticket as planned for later: only a human starts it (0032). A round on a backlog ticket, for a comment or a mention on it, answered and left the status and assignee alone. The work prompt said the work starts when a trusted human moves the ticket to ready or active.

On the acme team a trusted human commented on a backlog ticket, mentioning the PM: "can you have the developer work on this". The PM answered that it could not start the ticket from there, and asked the human to move it on the board. The human had asked for the work in plain words. Sending them to the board to do it themselves is the opposite of what they asked.

The prompt was the only thing in the way. `ost ticket assign` and `ost ticket move` work in that round. Filing a ticket and opening a pull request are refused in any round on a backlog ticket.

## Decision

- **A trusted human's ask on the ticket is their go-ahead.** In a round a trusted human started on a backlog ticket (`trigger: human`: their comment or mention on it), the backlog note says so. If they ask for the work to start, for the agent or a teammate, the agent:
  - assigns the ticket as they asked (`role:<role>`, a name, or `me`);
  - moves it to ready;
  - says on the ticket who has it;
  - hands back silent.

  The assignee starts the work in a round of its own: the move to ready lets the idle pull start it. A comment that only asks a question or comments keeps the answer-only behaviour.

- **The round itself still files and opens nothing.** `ost ticket create` and `ost pr open` stay refused in a round on a backlog ticket. Their refusal says the work starts when a trusted human moves the ticket on or asks for it, and what to do when a human asked in this round: assign the ticket and move it to ready.
- **Rounds a teammate or the office started keep the answer-only note.** A teammate's mention is never a human's go-ahead: only a trusted human starts new work.
- **A silent hand-back keeps what the agent did.** The round's start leaves a backlog ticket alone, so a silent hand-back of that round has nothing of its start to restore. It no longer gives the ticket back to whom the round found it with when the agent assigned it to itself. Nor does it hold the ticket from the agent's idle pull, as a silent hand-back otherwise does: the idle pull never starts a backlog ticket, and one the agent moved to ready itself is for it to start. The office records at the round's start whether a human asked for the work in chat (`fromChat`). That work's start takes even a backlog ticket, so a silent finish of it still puts the ticket back.
- **The office's wake instruction says the same.** The comment and mention wakes end with "A ticket in backlog stays in backlog until a trusted human asks for the work: then assign it as they asked and move it to ready; otherwise answer or update it, and do not start the work."

## Consequences

- A human asks for backlog work where they read it, on the ticket, and the right agent starts it without anyone touching the board.
- The work still starts in the assignee's own round, from ready, as any ticket does. The round that answered the human starts nothing itself, and the verb refusals are unchanged.
- An agent can misread a comment as a go-ahead. The cost is a ticket moved to ready by mistake, which the human sees on the ticket, since the agent says who has it there.
