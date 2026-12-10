---
title: "0041: An escalation asks the human once, with the blocked agent's question"
description: A PM that cannot unblock a ticket hands back blocked; the office gives the ticket to the requester and sends them the blocked agent's question once, linked, with one line of hers, and reminds them after a few working days.
sidebar:
  order: 41
---

**Status:** accepted ([issue 744](https://github.com/outstaff-ai/outstaff/issues/744)). Amends [0026](/decisions/0026-notices-lead-with-the-agents-message/): a blocked ticket given to a human by the PM's escalation leads with the blocked agent's question, not the PM's latest comment. Amends [0034](/decisions/0034-one-decision-unblocks-every-ticket/): the PM asks a question by escalating it, not by commenting it.

## Context

On the acme team, sam handed ACME-23 back as blocked. Its comment asked the human to pick option 1, 2 or 3, and mentioned them. `hand_back_blocked_to_pm` gave the ticket to the PM and woke her to unblock it. She could not, and within a minute the human was asked the same thing three times:

1. sam's comment on the ticket.
2. A direct message from the PM: "Reply 1, 2 or 3 on the ticket: ...". Her unblock round had ended blocked, and the chat desk reports a blocked round of the PM's to the requester itself, since nobody else would route the PM's own blocked work. An unblock round is not her own work, though.
3. The `notify_human_on_handoff` notice of her assignment to the human. It led with her comment on the ticket, which said "sam's comment above has the details" and then restated the three options.

`process/unblock.md` already told her to link the agent's comment instead of repeating its options (issues 693 and 699). The prompt was not enough: one slip sent the question twice more.

## Decision

- **The escalation is the PM's blocked hand-back.** In an `unblock` round, `ost handback blocked` means only a human can unblock the ticket. The office takes the round as `done` (it is over; no blocked item of the PM's is left behind) and raises `agent.escalated`. `escalated_to_requester` gives the ticket, still blocked, to the requester, for the PM, with no comment. The PM tries everything first, as before.
- **The human is told once, with the blocked agent's question.** `notify_human_on_handoff` sends the requester one message as the PM: the blocked agent's latest comment on the ticket, linked, then the first line of her `--message` (at most 200 characters), then `Blocked, needs you` with the ticket. More words of hers would repeat the question, so the office keeps one line. Nothing is sent when the blocked agent told the requester itself (`policies.hand_back.blocked_notify: agent`), or when the ticket is already with a human.
- **A question escalated and not answered is not escalated again.** The work state keeps each escalation that gave a ticket to its requester, across restarts, until a trusted human comments on the ticket, moves or assigns it, answers it elsewhere (`ticket.decision_given`), an agent gives the ticket to another agent, or it closes. A round the blocked agent starts itself does not close it: on the acme team a round of sam's queued before the escalation started a minute after it, took the ticket back from the human and ended blocked again, and the PM was woken to ask the same thing once more. While the question is open, `hand_back_blocked_to_pm` gives a blocked hand-back on the ticket straight back to the requester, blocked, with no note, no message and no PM round, and `notify_human_on_handoff` sends no second escalation notice.
- **The chat desk reports no blocked `unblock` round.** Like answering a question or a document comment, an unblock round changes no ticket of the requester's, so a blocked end of it tells no requester; the escalation does. This removes the second message whatever the round's status.
- **The verbs refuse the old path.** In an `unblock` round, `ost ticket assign` refuses to give a ticket to a human, and `ost ticket comment` refuses a comment that mentions a human (by tracker or code-host name, outside code). Both say to hand back blocked instead. A comment for the team (an answer for the blocked agent, a `Decision:`) names a human without "@".
- **A question that waits gets a reminder.** The work state looks, on the office's poll, at every ticket blocked and assigned to a human. Once `policies.unblock.remind_after` working days (default 2, `off` for none) passed since it first saw the ticket with that human, or since their last reminder, it raises `ticket.question_waiting`. `remind_human_of_question` sends one short message as the PM (as the blocked agent on a team without one): `A reminder: <agent>'s question still waits on your answer.`, linked, never restated. The next one comes after as many working days again. A ticket given to another human starts over, and one no longer with a human is forgotten. It rides on `policies.notify_handoff`.
- **Working days are Monday to Friday, in UTC.** The repository has no calendar helper, holidays or time zones per human; a whole working day is the unit, so a reminder never comes within minutes of the question.

## Why the office and not the prompt

The guidance already said it, and the PM still repeated the question. The office now owns everything that reaches the human: what the message says (the blocked agent's own comment, and one line of hers), how many go (one escalation, one reminder per period), and the assignment. A slip in her round can no longer send the question again: the verbs that would ask the human refuse, and her hand-back's words are cut to a line. Trimming or refusing any comment that restates the question was the other way; it needs judging whether two texts ask the same thing, which the office cannot do reliably, while a mention and an assignment are facts.

## Consequences

- The human gets the blocked agent's question once, in its own words, linked, and the ticket carries one question.
- A PM's unblock round that ends blocked is never a blocked work item of hers, so her work list shows no stray blocked item.
- A proposal that needs more than a line (a workaround as new work) still goes on the ticket as a comment, which names nobody.
- A blocked agent whose comment does not ask well is not rescued by the PM's comment any more; her one line has to say what is missing.
- With `blocked_notify: agent` the requester hears from the blocked agent only; the PM's escalation still gives them the ticket.
- A new blocker an agent raises on the ticket before the human answers the escalated question goes back to the human with no new message; the reminder links the agent's latest comment, which says it.
