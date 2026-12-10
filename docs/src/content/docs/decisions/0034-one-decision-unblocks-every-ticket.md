---
title: "0034: One human decision unblocks every ticket waiting on it"
description: A trusted human's answer, on any ticket, document or chat, wakes the PM once with every blocked ticket it settles; the PM asks a shared decision once, records it where the team finds it later, and every role looks for a decision already given before asking.
sidebar:
  order: 34
---

**Status:** proposed ([issue 707](https://github.com/outstaff-ai/outstaff/issues/707)). Amends [0027](/decisions/0027-stale-blocks-resolve-themselves/): a human's comment on another ticket no longer wakes the PM per ticket it names; the answer wakes her once. Extends [0028](/decisions/0028-periodic-board-sweep/) with one more reason. Amended by [0041](/decisions/0041-escalation-asks-the-human-once/): the PM asks a question by escalating it, and the office tells the human once.

## Context

On the acme team two tickets, ACME-167 and ACME-168, were blocked on the same scope question, and three more waited on them. The PM's plan document for another ticket asked the question again ("Scope of ACME-167: confirm rescoping it to the dashboard side"); the human answered "sure" in a comment on that line. Minutes later the PM revised the document and removed the question, so the answer showed nowhere in the tracker: it survived only in the office's event log. Nothing carried it to ACME-167 or ACME-168. Both stayed blocked for over a week while the PM listed them as waiting on the human, who had already answered. The plan kept that question unresolved while the other answered questions were marked resolved. The same scope had also been settled earlier, in a pull request comment and the approved plan, which no agent found before asking.

Under 0027 the office woke the PM on a blocked ticket only when the human it was assigned to commented on another ticket naming it, once per ticket, and not for a document comment or a chat message.

## Decision

- **An answer wakes the PM once, wherever it was given.** When a trusted human's ticket comment, document comment or chat message names tickets that are blocked and wait on a human, the work state raises `ticket.decision_given` once, listing every ticket the answer settles: the ones it names, the blocked tickets they block, and their blocked parent. For a document comment the text it is anchored to counts, since that is where the question is. A ticket waits on a human when it is blocked and assigned to a human, or to the PM, who holds a ticket that waits on another ticket's question. Who answered does not matter, as long as they are trusted: chat and document identities are not the tracker's. The ticket the comment is on is left out: the comment's own wake has it. `decision_given_to_pm` wakes the PM (kind `unblock`) with the list and the answer, its link and anchor text, under `policies.recheck_blocked`.
- **The same answer never wakes twice.** It is identified by the comment, or by the chat message (written to several agents, it is one answer), and each ticket is raised for it once, across restarts.
- **The PM asks a shared decision once.** When another ticket already asks the human the same question, she links the ticket as blocked by that one and keeps it, instead of asking again; the question lists every ticket that waits on it. When the answer comes, the link brings that ticket along, and she removes it before she gives the ticket back.
- **A decision outlives where it was taken.** Applying one, the PM records it in the team's decision log (one document per decision under `decisions/` in the knowledge store, unless the repository's conventions keep decision records elsewhere), in the body of the document it was given on (the question marked resolved with the answer, before the question is changed or removed, and every other answered question likewise), and in her notes. On each ticket it settles she comments `Decision:` with the question, the answer and the links, and gives the ticket back to whoever does its work.
- **Every role looks before it asks.** Before asking a human for a decision, an agent checks its notes, the approved plan, the decision log, the parent and linked tickets and their `Decision:` comments, and the linked pull request discussions, and applies and links what it finds.
- **The board sweep catches what was missed.** The work state keeps, per ticket, the latest decision given for it: an answer that raised `ticket.decision_given` for it, or a `Decision:` comment on it by an agent or a trusted human. The sweep lists a ticket that is still blocked with a human and has a decision given since it was blocked (reason `decided`, with the decision's link), and the PM applies it. It reads the store for those tickets only.

## Consequences

- The human answers once, anywhere the office hears, and is not asked again ticket by ticket.
- The office matches ticket keys; whether an answer settles a ticket is the PM's judgement. A comment that names a blocked ticket without deciding anything costs one PM round that changes nothing.
- A decision given in words that name no ticket (an answer in a chat thread about a ticket, say) is not caught by the office; the PM's own search and the role guidance cover it.
- The document comment that answered a removed question is recorded in the decision log and on the tickets, not only in the event log.
- A chat message now passes through the work state after it is judged, which only reads it. A message written to the PM wakes her twice: her chat session answers it, and the `unblock` round applies it.
- A ticket the PM keeps while it waits on another ticket's question is handed back `silent`, so the office does not give it to the human.
